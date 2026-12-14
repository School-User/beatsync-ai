"""Turn a stereo song into a 5.1 mix by splitting it into parts with Demucs (github.com/adefossez/demucs, MIT).

The web server imports this and starts it as a separate program, because Demucs needs PyTorch.
"surround.py --live" does the same to sound that is playing right now, for spotify_surround.py.
Vocals go to the center, drums to the front, bass to the subwoofer channel, and other
instruments plus the sides of the vocals to the back.
"""
import hashlib
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

HOME = Path('/mnt/1tb/beatsync-surround')               # Demucs and finished songs, about 40 MB each
PYTHON = Path('/mnt/1tb/ComfyUI/.venv/bin/python')      # already has PyTorch with GPU support
RATE = 44100
jobs, lock = {}, threading.Lock()


def output(song):
    info = song.stat()
    name = hashlib.sha1(f'{song}|{info.st_size}|{info.st_mtime_ns}'.encode()).hexdigest()[:20]
    return HOME / 'songs' / (name + '.flac')


def prepare(song):
    """Yield {'say': text} while the song is split, then {'ready': True} or {'failed': text}.
    Work carries on if the page closes, so the song is ready next time."""
    target, begin = output(song), time.monotonic()
    while not target.is_file():
        if not PYTHON.is_file() or not (HOME / 'lib/demucs').is_dir():
            yield {'failed': 'Surround is not set up on this computer. See _local/README.md.'}
            return
        with lock:                                       # one song at a time fits the GPU
            job = jobs.get(target)
            if not job and all(j.poll() is not None for j in jobs.values()):
                env = dict(os.environ, PYTHONPATH=str(HOME / 'lib'), HF_HUB_OFFLINE='1')   # the model is already here
                job = jobs[target] = subprocess.Popen([PYTHON, __file__, song, target], env=env, stdin=subprocess.DEVNULL)
        if job and job.poll() is not None:
            with lock:
                jobs.pop(target, None)                   # allow another try
            if not target.is_file():
                yield {'failed': 'Could not split this song. See the demo.py window for the reason.'}
                return
            break
        what = 'Splitting the song into parts' if job else 'Waiting for another song to finish'
        yield {'say': f'{what}… {time.monotonic() - begin:.0f} s'}
        time.sleep(1)
    yield {'ready': True}


def place(parts):
    """5.1 channels (L R C LFE BL BR) from {name: 2 x samples}. All channels added together give the song back."""
    import torch
    vocals = parts['vocals']
    middle, side = (vocals[0] + vocals[1]) / 2, (vocals[0] - vocals[1]) / 2
    back, bass = parts['other'], parts['bass'].mean(0)
    return torch.stack([parts['drums'][0], parts['drums'][1], middle, bass, back[0] + side, back[1] - side])


def mix(parts):
    sound = place(parts)
    return sound * min(1, 0.98 / max(sound.abs().max().item(), 1e-9))


def split(song, target):
    import numpy as np
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', song, '-map', '0:a:0', '-t', '900', '-f', 'f32le', '-ac', '2', '-ar', str(RATE), '-'],
                         capture_output=True, check=True).stdout
    sound = torch.from_numpy(np.frombuffer(raw, np.float32).copy()).view(-1, 2).T
    model = get_model('htdemucs')
    mean, scale = sound.mean(), sound.std() + 1e-8       # the levels Demucs was trained on
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    with torch.no_grad():
        parts = apply_model(model, ((sound - mean) / scale)[None], device=device, split=True, overlap=0.25)[0] * scale
    surround = mix(dict(zip(model.sources, parts)))
    data = (surround.T * 32767).round().clamp(-32768, 32767).to(torch.int16).numpy().tobytes()
    target.parent.mkdir(parents=True, exist_ok=True)
    draft = target.with_suffix('.part')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(RATE), '-ac', '6', '-channel_layout', '5.1', '-i', '-',
                    '-c:a', 'flac', '-f', 'flac', str(draft)], input=data, check=True)
    draft.rename(target)                                 # the page never sees a half-written song


HOP, AHEAD, BLEND = int(RATE * 0.5), int(RATE * 0.25), int(RATE * 0.1)
SPARE = 0.2                                              # seconds of sound kept ready in case the GPU is briefly busy


def live_parts(read, separate, names, window):
    """Split sound as it arrives. read(n) gives 2 x n samples or None at the end, separate(2 x window) gives parts x 2 x window.

    Every half second the model hears the last 7.8 s again. Only a piece near the end is used, with a little
    of what comes after it, and each piece fades into the next so the joins cannot be heard.
    Yields 6 x HOP samples, delayed by AHEAD + BLEND + HOP."""
    import torch
    heard = torch.zeros(2, window)
    tail = torch.zeros(len(names), 2, BLEND)
    rise = torch.sin(torch.linspace(0, torch.pi / 2, BLEND)) ** 2
    end = window - AHEAD
    while (new := read(HOP)) is not None:
        heard = torch.cat([heard[:, HOP:], new], 1)
        parts = separate(heard) if heard.abs().max() > 1e-5 else torch.zeros(len(names), 2, window)
        piece = parts[:, :, end - HOP - BLEND:end].clone()
        piece[:, :, :BLEND] = tail * (1 - rise) + piece[:, :, :BLEND] * rise
        tail, piece = piece[:, :, HOP:], piece[:, :, :HOP]
        # Whatever the model missed stays in the song, with the other instruments.
        piece[names.index('other')] += heard[:, end - HOP - BLEND:end - BLEND] - piece.sum(0)
        yield place(dict(zip(names, piece)))


def live(source, sink, group):
    # If the source is missing, parec records the headphones instead, and the sound loops as an echo.
    sinks = subprocess.run(['pactl', 'list', 'short', 'sinks'], capture_output=True, text=True, check=True).stdout
    if source not in [line.split('\t')[1] for line in sinks.splitlines()]:
        sys.exit(f'{source} is missing, so the split cannot hear only Spotify.')
    import numpy as np
    import torch
    from demucs.pretrained import get_model
    model = get_model('htdemucs')
    model = model.models[0].cuda().eval()                # fails without the GPU, and the caller falls back
    window = int(model.segment * RATE)

    def separate(sound):
        mean, scale = sound.mean(), sound.std() + 1e-5
        with torch.inference_mode(), torch.autocast('cuda', dtype=torch.float16):
            return (model(((sound - mean) / scale)[None].cuda())[0].float() * scale).cpu()

    for _ in range(3):                                   # the first runs are slow
        separate(torch.randn(2, window) * 0.1)
    stay = ['setpriv', '--pdeathsig', 'TERM']            # these stop when this program does
    raw = ['--raw', '--format=float32le', f'--rate={RATE}', f'--property=node.group={group}']
    ears = subprocess.Popen([*stay, 'parec', '-d', source + '.monitor', *raw, '--property=node.dont-fallback=true', '--property=node.dont-reconnect=true', '--channels=2', '--latency-msec=40'], stdout=subprocess.PIPE)
    mouth = subprocess.Popen([*stay, 'pacat', '-p', '-d', sink, *raw, '--property=node.dont-fallback=true', '--property=node.dont-reconnect=true', '--channels=6', '--latency-msec=600',
                              '--channel-map=front-left,front-right,front-center,lfe,rear-left,rear-right'], stdin=subprocess.PIPE)

    def read(n):
        data = ears.stdout.read(n * 8)
        return torch.from_numpy(np.frombuffer(data, np.float32).copy()).view(-1, 2).T if len(data) == n * 8 else None

    first = True
    for sound in live_parts(read, separate, model.sources, window):
        if first:
            mouth.stdin.write(bytes(int(SPARE * RATE) * 24))
            print('ready', flush=True)
        first = False
        mouth.stdin.write(sound.T.contiguous().numpy().tobytes())
        mouth.stdin.flush()


if __name__ == '__main__':
    if sys.argv[1] == '--live':
        live(*sys.argv[2:])
    else:
        split(sys.argv[1], Path(sys.argv[2]))
