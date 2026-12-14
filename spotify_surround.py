"""Live surround for Spotify on headphones, with PipeWire. Nothing is recorded or saved.

Spotifast's sound passes through virtual speakers on its way to the headphones. A neural network (Demucs,
in surround.py) splits it into parts while it plays: vocals in the center, drums in front, bass everywhere and
other instruments behind you. That adds a delay of about a second, so pausing takes a moment.
Without the GPU it uses a simple guess instead: what both stereo channels share stays in front, and what
differs (echoes, wide guitars and synths) goes behind you.
Run python3 spotify_surround.py to use it without the web page. Stop with Ctrl+C.
"""
import json
import math
import os
import random
import select
import struct
import subprocess
import tempfile
import threading
import time
import wave
from pathlib import Path

import surround

SINK, APP = 'beatsync_surround', 'Spotifast'
SOFA = '/usr/share/libmysofa/MIT_KEMAR_normal_pinna.sofa'
LEVEL = 1.0                                              # before the limiter. Keeps Spotify about as loud as usual
LIMIT = 0.7
ECHO = 0.18
BASS = 1.2                                               # the measurements have no deep bass, so add it directly
# Where the parts go. Speakers are name: (degrees to the left, ((input, loudness), ...), delay in seconds).
# The speaker measurements color the sound, and tone brings it back: (filter, Hz, Q, dB).
SIMPLE = {
    'inputs': {'L': 'FL', 'R': 'FR'},
    'speakers': {'fl': (40, (('L', 0.8),), 0), 'fr': (-40, (('R', 0.8),), 0), 'fc': (0, (('L', 0.4), ('R', 0.4)), 0),
                 'bl': (130, (('L', 0.9), ('R', -0.9)), 0.013), 'br': (-130, (('L', -0.9), ('R', 0.9)), 0.019)},
    'tone': [('bq_peaking', 3000, 0.9, -13), ('bq_peaking', 220, 0.8, 3)],
}
SPLIT = {
    'inputs': {'L': 'FL', 'R': 'FR', 'C': 'FC', 'S': 'LFE', 'BL': 'RL', 'BR': 'RR'},
    'speakers': {'fl': (45, (('L', 1),), 0), 'fr': (-45, (('R', 1),), 0), 'fc': (0, (('C', 1),), 0),
                 'bl': (120, (('BL', 1),), 0), 'br': (-120, (('BR', 1),), 0)},
    'tone': [('bq_peaking', 3000, 0.9, -15), ('bq_peaking', 220, 0.8, 2), ('bq_peaking', 620, 0.9, 4)],
}
lock = threading.Lock()                                  # one page controls the speakers at a time
control = {}


def echo(path, rate=48000):
    """Write the echo of a living room: a few bounces off the walls, then a fading blur. Same as spatial.js."""
    n = int(rate * 0.35)
    ears = [[0.0] * n, [0.0] * n]
    for ms, *gains in ((7, .5, .3), (11, .25, .45), (17, .35, .2), (23, .15, .3), (31, .25, .15), (41, .1, .2)):
        for side, gain in enumerate(gains):
            ears[side][round((ms + 0.4 * side) / 1000 * rate)] += gain
    for ear in ears:
        for i in range(int(rate * 0.015), n):
            ear[i] += random.uniform(-.03, .03) * math.exp(-6.9 * i / n) * min(1, (i / rate - 0.015) / 0.02)
    with wave.open(str(path), 'wb') as f:
        f.setparams((2, 2, rate, n, 'NONE', None))
        f.writeframes(b''.join(struct.pack('<2h', *(round(x * 32767) for x in pair)) for pair in zip(*ears)))


def config(layout, name, target, room):
    speakers, tone = layout['speakers'], layout['tone']
    nodes, links = [], []

    def node(name, label, control='', settings='', kind='builtin'):
        nodes.append(f'{{ type = {kind} label = {label} name = {name} config = {{ {settings} }} control = {{ {control} }} }}')

    def link(*names):
        """Connect a chain. 'name' uses its usual ports, 'name:port' a special one."""
        for start, end in zip(names, names[1:]):
            links.append(f'{{ output = "{start if ":" in start else start + ":Out"}" input = "{end if ":" in end else end + ":In"}" }}')

    for side in layout['inputs']:
        node(f'in{side}', 'copy')
        node(f'neg{side}', 'invert')
        link(f'in{side}', f'neg{side}')
    node('both', 'mixer', '"Gain 1" = 0.5 "Gain 2" = 0.5')
    node('bass', 'bq_lowpass', '"Freq" = 70 "Q" = 0.6')
    link('inL', 'both:In 1')
    link('inR', 'both:In 2')
    link('both', 'bass')
    for i, (spot, (angle, sources, delay)) in enumerate(speakers.items(), 1):
        node(f'{spot}m', 'mixer', ' '.join(f'"Gain {n}" = {abs(gain)}' for n, (_, gain) in enumerate(sources, 1)))
        node(f'{spot}d', 'delay', f'"Delay (s)" = {delay}', '"max-delay" = 0.1')
        node(spot, 'spatializer', f'"Azimuth" = {angle % 360}.0 "Elevation" = 0.0 "Radius" = 1.4',
             f'filename = "{SOFA}" gain = {LEVEL}', 'sofa')
        for n, (source, gain) in enumerate(sources, 1):
            link(f'{"neg" if gain < 0 else "in"}{source}', f'{spot}m:In {n}')
        for side in 'LR':
            link(f'{spot}:Out {side}', f'sum{side}:In {i}')
        link(f'{spot}m', f'{spot}d', spot)

    # Echo and tone for each ear. Then a limiter, built from simple parts because PipeWire has none:
    # find the loudest moment of the last 28 ms in either ear, smooth it, and turn both ears down by
    # that much. The sound waits 30 ms so it is already turned down when a loud moment arrives.
    for n, side in enumerate('LR'):
        node(f'sum{side}', 'mixer')
        node(f'room{side}', 'convolver', settings=f'filename = "{room}" channel = {n}')
        node(f'soft{side}', 'bq_lowpass', '"Freq" = 5000 "Q" = 0.7')
        node(f'mix{side}', 'mixer', f'"Gain 2" = {ECHO} "Gain 3" = {BASS} "Gain 4" = {LEVEL}')
        link('bass', f'mix{side}:In 3')
        link(f'sum{side}', f'mix{side}:In 1')
        link(f'sum{side}', f'room{side}', f'soft{side}', f'mix{side}:In 2')
        if 'S' in layout['inputs']:
            link('inS', f'mix{side}:In 4')               # low notes have no direction
        for i, (label, freq, q, gain) in enumerate(tone):
            node(f'tone{i}{side}', label, f'"Freq" = {freq} "Q" = {q} "Gain" = {gain}')
        node(f'wait{side}', 'delay', '"Delay (s)" = 0.03', '"max-delay" = 0.1')
        node(f'abs{side}', 'abs')
        node(f'turn{side}', 'mult')
        node(f'out{side}', 'clamp', '"Min" = -0.98 "Max" = 0.98')
        last = [f'mix{side}', *(f'tone{i}{side}' for i in range(len(tone)))]
        link(*last, f'wait{side}', f'turn{side}:In 1')
        link(last[-1], f'abs{side}', f'loud:In {n + 1}')
        link('gain', f'turn{side}:In 2')
        link(f'turn{side}', f'out{side}')
    node('loud', 'max')
    node('peak', 'max')
    link('loud', 'peak:In 1')
    for i in range(1, 8):
        node(f'hold{i}', 'delay', f'"Delay (s)" = {i * 0.004:.3f}', '"max-delay" = 0.1')
        link('loud', f'hold{i}', f'peak:In {i + 1}')
    node('smooth', 'bq_lowpass', '"Freq" = 20 "Q" = 0.5')
    node('over', 'clamp', f'"Min" = {LIMIT} "Max" = 100.0')
    node('flip', 'recip')
    node('gain', 'linear', f'"Mult" = {LIMIT} "Add" = 0.0')
    link('peak', 'smooth', 'over', 'flip', 'gain')
    newline = '\n          '
    where = ' '.join(layout['inputs'].values())
    inputs = ' '.join(f'"in{side}:In"' for side in layout['inputs'])
    return f'''
context.properties = {{ log.level = 1 }}
context.spa-libs = {{ audio.convert.* = audioconvert/libspa-audioconvert support.* = support/libspa-support }}
context.modules = [
  {{ name = libpipewire-module-rt flags = [ ifexists nofail ] }}
  {{ name = libpipewire-module-protocol-native }}
  {{ name = libpipewire-module-client-node }}
  {{ name = libpipewire-module-adapter }}
  {{ name = libpipewire-module-filter-chain
    args = {{
      node.description = "BeatSync Spotify Surround"
      filter.graph = {{
        nodes = [
          {newline.join(nodes)}
        ]
        links = [
          {newline.join(links)}
        ]
        inputs = [ {inputs} ]
        outputs = [ "outL:Out" "outR:Out" ]
      }}
      capture.props = {{ node.name = "{name}" media.class = Audio/Sink audio.channels = {len(layout["inputs"])} audio.position = [ {where} ]
        node.group = {SINK} priority.session = 0 }}
      playback.props = {{ node.name = "{name}_out" node.group = {SINK} target.object = "{target}" node.dont-fallback = true node.linger = true
        node.passive = true audio.channels = 2 audio.position = [ FL FR ] }}
    }}
  }}
]
'''


def pactl(*args):
    return subprocess.run(['pactl', *args], capture_output=True, text=True, timeout=5, check=True).stdout


def sink_names():
    return [line.split('\t')[1] for line in pactl('list', 'short', 'sinks').splitlines()]


def node_id(name):
    for n in json.loads(subprocess.run(['pw-dump'], capture_output=True, timeout=5, check=True).stdout):
        if n.get('info', {}).get('props', {}).get('node.name') == name:
            return n['id']


def move(target, only_from=None):
    """Send Spotifast's sound to target. Returns its streams."""
    sinks = {s['name']: s['index'] for s in json.loads(pactl('-f', 'json', 'list', 'sinks'))}
    streams = [s for s in json.loads(pactl('-f', 'json', 'list', 'sink-inputs'))
               if s['properties'].get('application.name') == APP]
    for s in streams:
        if s['sink'] != sinks.get(target) and (only_from is None or s['sink'] == sinks.get(only_from)):
            try:
                pactl('move-sink-input', str(s['index']), target)
            except subprocess.CalledProcessError:
                pass                                     # it ended just now, as streams do between songs
    return streams


def hear(left, right, x=0, toward=0, fit=1):
    """Degrees to the left and loudness of a speaker, from where the listener is now. Same as hear() in spatial.js."""
    angle = -math.radians(left)
    dx, dz = math.sin(angle) - x, math.cos(angle) - toward
    a = math.atan2(dx, dz) - right
    side = max(-math.pi / 2, min(math.pi / 2, math.asin(math.sin(a)) * fit))
    return -math.degrees(math.pi - side if math.cos(a) < 0 else side) % 360, 1 / max(0.5, math.hypot(dx, dz))


def aim(right, x=0, toward=0, fit=1):
    """Keep the speakers in place while the listener turns (radians to the right) and moves (meters)."""
    pipe = control.get('pipe')
    if not pipe or max(abs(x), abs(toward)) > 0.5 or not 0.8 < fit < 1.2:
        return
    params = []
    for name, (angle, sources, _) in control['speakers'].items():
        degrees, gain = hear(angle, right, x, toward, fit)
        params.append(f'"{name}:Azimuth" {degrees:.1f}')
        params += [f'"{name}m:Gain {n}" {abs(loud) * gain:.3f}' for n, (_, loud) in enumerate(sources, 1)]
    params = ' '.join(params)
    try:
        pipe.write(f"set-param {control['node']} Props {{ params = [ {params} ] }}\n")
        pipe.flush()
    except (OSError, ValueError):
        pass                                             # the surround just stopped


def start(command, **options):
    """Start a program that stops when this one does."""
    return subprocess.Popen(['setpriv', '--pdeathsig', 'TERM', *map(str, command)], **options)


def run(layout, target, on):
    """Surround with one layout while this runs. Returns True if the split stopped and the simple way should take over."""
    quiet, running, files = subprocess.DEVNULL, [], tempfile.TemporaryDirectory()
    split = layout is not SIMPLE
    name = SINK + '_parts' if split else SINK
    try:
        conf, room = Path(files.name, 'surround.conf'), Path(files.name, 'echo.wav')
        echo(room)
        conf.write_text(config(layout, name, target, room))
        chain = start(['pipewire', '-c', conf], stdin=quiet, stdout=quiet)
        running.append(chain)
        for _ in range(50):
            node = node_id(name)
            if node or chain.poll() is not None:
                break
            time.sleep(0.1)
        if not node:
            yield {'failed': 'Surround did not start. See the demo.py window.'}
            return False
        # This program stays open to move the speakers. It also owns the channel that Spotifast plays into for
        # the split, so the channel goes away with it.
        cli = start(['pw-cli'], stdin=subprocess.PIPE, stdout=quiet, stderr=quiet, text=True)
        running.append(cli)
        if split:
            cli.stdin.write(f'create-node adapter {{ factory.name=support.null-audio-sink node.name={SINK} '
                            f'node.description="BeatSync Spotify Surround" media.class=Audio/Sink audio.position=[FL FR] '
                            f'audio.rate={surround.RATE} node.group={SINK} priority.session=0 object.linger=false }}\n')
            cli.stdin.flush()
            for _ in range(30):
                if SINK in sink_names():
                    break
                time.sleep(0.1)
            else:
                return True
            env = dict(os.environ, PYTHONPATH=str(surround.HOME / 'lib'), HF_HUB_OFFLINE='1')
            worker = start([surround.PYTHON, surround.__file__, '--live', SINK, name, SINK], env=env, stdin=quiet, stdout=subprocess.PIPE)
            running.append(worker)
            for _ in range(80):                          # normally about 5 seconds
                yield {'say': 'Loading the AI that splits the music…'}
                if select.select([worker.stdout], [], [], 0.5)[0]:
                    break
            if worker.poll() is not None or not select.select([worker.stdout], [], [], 0)[0] or not worker.stdout.readline():
                return True
        control.update(pipe=cli.stdin, node=node, speakers=layout['speakers'])
        while chain.poll() is None:
            if split and worker.poll() is not None:
                return True
            streams = move(SINK)                         # also catches a stream that starts later
            yield {'say': on if streams else 'Play a song in Spotifast to hear it in surround.',
                   'playing': any(not s['corked'] for s in streams)}
            time.sleep(1)
        yield {'failed': 'Surround stopped. Turn it on again.'}
        return False
    finally:
        control.clear()
        try:
            move(target, only_from=SINK)
        except (OSError, subprocess.SubprocessError, ValueError, KeyError):
            pass                                         # PipeWire falls back to the default output
        for process in reversed(running):
            process.terminate()
            try:
                process.wait(5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        files.cleanup()


def stream(target=None):
    """Surround is on while this runs. Yields {'say': text}; closing it puts everything back."""
    if not lock.acquire(timeout=4):
        yield {'failed': 'Spotify surround is already on in another tab.'}
        return
    try:
        if node_id(SINK):                                # another demo.py, or this file run by itself
            yield {'failed': 'Spotify surround is already on in another window.'}
            return
        target = target or pactl('get-default-sink').strip()
        if 'surround' in target:
            yield {'failed': 'Run "surround off" in a terminal first, or the two effects stack.'}
            return
        if not Path(SOFA).is_file():
            yield {'failed': 'The speaker measurements are missing. Install libmysofa.'}
            return
        on = 'Spotify surround on'
        if surround.PYTHON.is_file() and (surround.HOME / 'lib/demucs').is_dir():
            if not (yield from run(SPLIT, target, 'Spotify surround on · AI split · pausing takes about a second')):
                return
            on += ' · simple, because the AI split stopped. See the demo.py window.'
        yield from run(SIMPLE, target, on)
    except (OSError, subprocess.SubprocessError, ValueError, KeyError):
        yield {'failed': 'Could not reach the sound system.'}
    finally:
        lock.release()


if __name__ == '__main__':
    said = None
    events = stream()
    try:
        for item in events:
            text = item.get('say') or item['failed']
            if text != said:
                print(text, flush=True)
            said = text
    except KeyboardInterrupt:
        events.close()
