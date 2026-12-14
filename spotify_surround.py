"""Live surround for Spotify on headphones, with PipeWire. Nothing is recorded or saved.

Spotifast's sound passes through virtual speakers on its way to the headphones. Vocals and drums are
usually the same in both stereo channels, so that part goes to the front and center. What differs
(echoes, wide guitars and synths) goes behind you. This is an estimate, not separate instruments.
Run python3 spotify_surround.py to use it without the web page. Stop with Ctrl+C.
"""
import json
import math
import os
import subprocess
import tempfile
import threading
import time
from pathlib import Path

SINK, APP = 'beatsync_surround', 'Spotifast'
SOFA = '/usr/share/libmysofa/MIT_KEMAR_normal_pinna.sofa'
LEVEL = 0.35
# name: (degrees to the left, left mix, right mix, delay in seconds)
SPEAKERS = {'fl': (40, 0.8, 0, 0), 'fr': (-40, 0, 0.8, 0), 'fc': (0, 0.4, 0.4, 0),
            'bl': (130, 0.9, -0.9, 0.013), 'br': (-130, -0.9, 0.9, 0.019)}
lock = threading.Lock()                                  # one page controls the speakers at a time
control = {}


def config(target):
    nodes, links = [], []
    for side in 'LR':
        nodes.append(f'{{ type = builtin label = copy name = in{side} }}')
        nodes.append(f'{{ type = builtin label = invert name = neg{side} }}')
        nodes.append(f'{{ type = builtin label = mixer name = out{side} }}')
        links.append(f'{{ output = "in{side}:Out" input = "neg{side}:In" }}')
    for i, (name, (angle, left, right, delay)) in enumerate(SPEAKERS.items(), 1):
        nodes.append(f'{{ type = builtin label = mixer name = {name}m control = {{ "Gain 1" = {abs(left)} "Gain 2" = {abs(right)} }} }}')
        nodes.append(f'{{ type = builtin label = delay name = {name}d config = {{ "max-delay" = 0.1 }} control = {{ "Delay (s)" = {delay} }} }}')
        nodes.append(f'{{ type = sofa label = spatializer name = {name} config = {{ filename = "{SOFA}" gain = {LEVEL} }} '
                     f'control = {{ "Azimuth" = {angle % 360}.0 "Elevation" = 0.0 "Radius" = 1.4 }} }}')
        for n, side, gain in ((1, 'L', left), (2, 'R', right)):
            links.append(f'{{ output = "{"neg" if gain < 0 else "in"}{side}:Out" input = "{name}m:In {n}" }}')
        links += [f'{{ output = "{name}m:Out" input = "{name}d:In" }}', f'{{ output = "{name}d:Out" input = "{name}:In" }}',
                  f'{{ output = "{name}:Out L" input = "outL:In {i}" }}', f'{{ output = "{name}:Out R" input = "outR:In {i}" }}']
    newline = '\n          '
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
        inputs = [ "inL:In" "inR:In" ]
        outputs = [ "outL:Out" "outR:Out" ]
      }}
      capture.props = {{ node.name = "{SINK}" media.class = Audio/Sink audio.channels = 2 audio.position = [ FL FR ] priority.session = 0 }}
      playback.props = {{ node.name = "{SINK}_out" target.object = "{target}" node.dont-fallback = true node.linger = true
        node.passive = true audio.channels = 2 audio.position = [ FL FR ] }}
    }}
  }}
]
'''


def pactl(*args):
    return subprocess.run(['pactl', *args], capture_output=True, text=True, timeout=5, check=True).stdout


def node_id():
    for n in json.loads(subprocess.run(['pw-dump'], capture_output=True, timeout=5, check=True).stdout):
        if n.get('info', {}).get('props', {}).get('node.name') == SINK:
            return n['id']


def move(target, only_from=None):
    """Send Spotifast's sound to target. Returns how many of its streams exist."""
    sinks = {s['name']: s['index'] for s in json.loads(pactl('-f', 'json', 'list', 'sinks'))}
    streams = [s for s in json.loads(pactl('-f', 'json', 'list', 'sink-inputs'))
               if s['properties'].get('application.name') == APP]
    for s in streams:
        if s['sink'] != sinks.get(target) and (only_from is None or s['sink'] == sinks.get(only_from)):
            pactl('move-sink-input', str(s['index']), target)
    return len(streams)


def turn(right):
    """Keep the speakers in place while the head faces `right` radians to the right."""
    pipe = control.get('pipe')
    if not pipe or not math.isfinite(right):
        return
    degrees = math.degrees(right)
    # Turning right moves every speaker to the left, and left is the positive direction here.
    params = ' '.join(f'"{n}:Azimuth" {(s[0] + degrees) % 360:.1f}' for n, s in SPEAKERS.items())
    try:
        pipe.write(f"set-param {control['node']} Props {{ params = [ {params} ] }}\n")
        pipe.flush()
    except (OSError, ValueError):
        pass                                             # the surround just stopped


def stream(target=None):
    """Surround is on while this runs. Yields {'say': text}; closing it puts everything back."""
    if not lock.acquire(timeout=4):
        yield {'failed': 'Spotify surround is already on in another tab.'}
        return
    chain = cli = conf = None
    try:
        target = target or pactl('get-default-sink').strip()
        if 'surround' in target:
            yield {'failed': 'Run "surround off" in a terminal first, or the two effects stack.'}
            return
        if not Path(SOFA).is_file():
            yield {'failed': 'The speaker measurements are missing. Install libmysofa.'}
            return
        fd, conf = tempfile.mkstemp(suffix='.conf')
        with os.fdopen(fd, 'w') as f:
            f.write(config(target))
        chain = subprocess.Popen(['setpriv', '--pdeathsig', 'TERM', 'pipewire', '-c', conf], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
        for _ in range(50):
            node = node_id()
            if node or chain.poll() is not None:
                break
            time.sleep(0.1)
        if not node:
            yield {'failed': 'Surround did not start. See the demo.py window.'}
            return
        cli = subprocess.Popen(['pw-cli'], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, text=True)
        control.update(pipe=cli.stdin, node=node)
        while chain.poll() is None:
            playing = move(SINK)                         # also catches a stream that starts later
            yield {'say': 'Spotify surround on' if playing else 'Play a song in Spotifast to hear it in surround.'}
            time.sleep(1)
        yield {'failed': 'Surround stopped. Turn it on again.'}
    except (OSError, subprocess.SubprocessError, ValueError, KeyError):
        yield {'failed': 'Could not reach the sound system.'}
    finally:
        control.clear()
        try:
            if chain:
                move(target, only_from=SINK)
        except (OSError, subprocess.SubprocessError, ValueError, KeyError):
            pass                                         # PipeWire falls back to the default output
        for process in (cli, chain):
            if process:
                process.terminate()
                process.wait(5)
        if conf:
            os.unlink(conf)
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
