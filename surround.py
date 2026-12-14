"""Turn a stereo song into a 5.1 mix by splitting it into parts with Demucs (github.com/adefossez/demucs, MIT).

The web server imports this and starts it as a separate program, because Demucs needs PyTorch.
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


def mix(parts):
    """5.1 channels (L R C LFE BL BR) from {name: 2 x samples}. All channels added together give the song back."""
    import torch
    vocals = parts['vocals']
    middle, side = (vocals[0] + vocals[1]) / 2, (vocals[0] - vocals[1]) / 2
    back, bass = parts['other'], parts['bass'].mean(0)
    sound = torch.stack([parts['drums'][0], parts['drums'][1], middle, bass, back[0] + side, back[1] - side])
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


if __name__ == '__main__':
    split(sys.argv[1], Path(sys.argv[2]))
