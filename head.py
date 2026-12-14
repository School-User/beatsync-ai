"""Read head movement from headphones that use the Android head tracker HID protocol (Sony ULT WEAR, XM5...).

Protocol: https://source.android.com/docs/core/interaction/sensors/head-tracker-hid-protocol
How to wake the Sony sensor was learned from github.com/NicholasSlattery/sony-head-tracker (MIT).
Run python3 head.py to check the headphones without the web page.
"""
import fcntl
import json
import os
import select
import subprocess
import time
from pathlib import Path

MARKER = b'#AndroidHeadTracker#'
SENSOR, TRACKER = 0x20, 0xE1
DESCRIPTION, INTERVAL, ROTATION = 0x200308, 0x20030E, 0x200544
ALL_EVENTS, FULL_POWER, ACL = 0x200841, 0x200851, 0x20F800


def parse(desc):
    """(is this a sensor collection of the right type?, [fields]) from a HID report descriptor."""
    fields, usages, low, offsets = [], [], None, {}
    g = dict(page=0, lmin=0, lmax=0, pmin=0, pmax=0, exp=0, size=0, count=0, id=0)
    stack, tracker, i = [], False, 0
    while i < len(desc):
        head = desc[i]
        size = (0, 1, 2, 4)[head & 3]
        raw = desc[i + 1:i + 1 + size]
        n, signed = int.from_bytes(raw, 'little'), int.from_bytes(raw, 'little', signed=True)
        tag, i = head & 0xFC, i + 1 + size
        full = n if size == 4 else g['page'] << 16 | n
        if tag == 0x04: g['page'] = n
        elif tag == 0x14: g['lmin'] = signed
        elif tag == 0x24: g['lmax'] = signed if g['lmin'] < 0 else n
        elif tag == 0x34: g['pmin'] = signed
        elif tag == 0x44: g['pmax'] = signed if g['pmin'] < 0 else n
        elif tag == 0x54: g['exp'] = (n & 15) - 16 if n & 8 else n & 15
        elif tag == 0x74: g['size'] = n
        elif tag == 0x84: g['id'] = n
        elif tag == 0x94: g['count'] = n
        elif tag == 0xA4: stack.append(dict(g))
        elif tag == 0xB4 and stack: g = stack.pop()
        elif tag == 0x08: usages.append(full)
        elif tag == 0x18: low = full
        elif tag == 0x28 and low is not None: usages += range(low, min(full, low + 255) + 1)
        elif tag in (0x80, 0x90, 0xA0, 0xB0, 0xC0):
            if tag == 0xA0 and n == 1 and usages[:1] == [SENSOR << 16 | TRACKER]:
                tracker = True
            if tag in (0x80, 0xB0):
                kind = 'input' if tag == 0x80 else 'feature'
                at = offsets.get((kind, g['id']), 0)
                fields.append(dict(g, kind=kind, at=at, usages=usages, variable=bool(n & 2)))
                offsets[kind, g['id']] = at + g['size'] * g['count']
            usages, low = [], None
    return tracker, fields


def find(fields, kind, usage):
    return next((f for f in fields if f['kind'] == kind and usage in f['usages']), None)


def length(fields, kind, report):
    """Bytes in a report, with room for its id."""
    return 1 + (max(f['at'] + f['size'] * f['count'] for f in fields if (f['kind'], f['id']) == (kind, report)) + 7) // 8


def values(field, body):
    """Scaled numbers of one field. body excludes the report id."""
    bits, out = int.from_bytes(body, 'little'), []
    for i in range(field['count']):
        raw = bits >> field['at'] + i * field['size'] & (1 << field['size']) - 1
        if field['lmin'] < 0 and raw >> field['size'] - 1:
            raw -= 1 << field['size']
        if field['pmin'] or field['pmax']:
            share = (raw - field['lmin']) / (field['lmax'] - field['lmin'])
            raw = (field['pmin'] + share * (field['pmax'] - field['pmin'])) * 10 ** field['exp']
        out.append(raw)
    return out


def put(body, at, size, value):
    bits = int.from_bytes(body, 'little')
    bits = bits & ~((1 << size) - 1 << at) | value << at
    return bits.to_bytes(len(body), 'little')


def switch_on(fields, report, body):
    """The same feature report with the sensor powered, reporting everything, about every 20 ms."""
    for usage in (ACL, FULL_POWER, ALL_EVENTS):
        f = find(fields, 'feature', usage)
        if f and f['id'] == report:
            index = f['usages'].index(usage)
            if f['variable']:
                for i in range(f['count']):
                    body = put(body, f['at'] + i * f['size'], f['size'], int(i == index))
            else:
                body = put(body, f['at'], f['size'], f['lmin'] + index)
    f = find(fields, 'feature', INTERVAL)
    if f and f['id'] == report:
        raw = f['lmin']                                   # the fastest rate, unless it is below 20 ms
        if f['pmax'] > f['pmin']:
            want = max(0.02 / 10 ** f['exp'], f['pmin'])
            raw += round((min(want, f['pmax']) - f['pmin']) / (f['pmax'] - f['pmin']) * (f['lmax'] - f['lmin']))
        body = put(body, f['at'], f['size'], raw)
    return body


def feature(fd, nr, data):
    """Get (7) or set (6) a feature report through hidraw."""
    buf = bytearray(data)
    n = fcntl.ioctl(fd, 3 << 30 | len(buf) << 16 | ord('H') << 8 | nr, buf)
    return bytes(buf[:n]) if nr == 7 else None


def wake_bluetooth():
    """Ask connected headphones for their motion sensor. After a reboot they may reconnect for sound only."""
    hid = '00001124-0000-1000-8000-00805f9b34fb'
    bus = ['busctl', '--json=short', '--timeout=8', 'call', 'org.bluez']
    try:
        found = subprocess.run([*bus, '/', 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects'],
                               capture_output=True, timeout=10, check=True).stdout
        for path, parts in json.loads(found)['data'][0].items():
            device = {k: v['data'] for k, v in parts.get('org.bluez.Device1', {}).items()}
            if device.get('Connected') and device.get('Icon', '').startswith('audio-') and hid in device.get('UUIDs', []):
                subprocess.run([*bus, path, 'org.bluez.Device1', 'ConnectProfile', 's', hid], capture_output=True, timeout=10)
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, IndexError):
        pass                                              # no Bluetooth: the page asks the user to connect


def connect():
    """(open file, fields) of the first real head tracker, or None. Nothing is written to other devices."""
    for node in sorted(Path('/sys/class/hidraw').glob('hidraw*')):
        try:
            tracker, fields = parse((node / 'device/report_descriptor').read_bytes())
        except OSError:
            continue
        if not tracker or not find(fields, 'input', ROTATION):
            continue
        fd = os.open('/dev/' + node.name, os.O_RDWR | os.O_NONBLOCK)
        try:
            ids = sorted({f['id'] for f in fields if f['kind'] == 'feature'})
            reports = {k: feature(fd, 7, bytes([k]).ljust(length(fields, 'feature', k), b'\0')) for k in ids}
            if any(MARKER in r for r in reports.values()):
                wanted = [find(fields, 'feature', u) for u in (ACL, FULL_POWER, ALL_EVENTS, INTERVAL)]
                wanted = {f['id'] for f in wanted if f}
                for k in wanted:
                    feature(fd, 6, bytes(len(reports[k])).replace(b'\0', bytes([k]), 1))
                # The ULT WEAR can say it is on and send nothing. Off, then on, starts it.
                time.sleep(0.5)
                for k in wanted:
                    feature(fd, 6, bytes([k]) + switch_on(fields, k, reports[k][1:]))
                return fd, fields
        except OSError:
            os.close(fd)
            raise
        os.close(fd)
    return None


def stream():
    """Endless dicts: {'say': message} or {'r': [x, y, z]}, the head's rotation vector in radians."""
    while True:
        fd = None
        try:
            found = connect()
            if not found:
                yield {'say': 'Connect your headphones to this laptop over Bluetooth.'}
                wake_bluetooth()
                time.sleep(2)
                continue
            fd, fields = found
            field = find(fields, 'input', ROTATION)
            yield {'say': 'Headphones found. Waiting for movement…'}
            while True:
                if not select.select([fd], [], [], 3)[0]:
                    yield {'say': 'The sensor is quiet. Wear the headphones and play the song through them.'}
                    break                                 # reconnect, which restarts the sensor
                report = os.read(fd, 4096)
                if not report:
                    break
                if field['id']:
                    if report[0] != field['id']:
                        continue
                    report = report[1:]
                yield {'r': [round(v, 4) for v in values(field, report)[:3]]}
        except PermissionError:
            yield {'say': 'No permission to read the sensor. See "Head tracking" in _local/README.md.'}
            time.sleep(3)
        except OSError:
            yield {'say': 'The headphones disconnected or did not answer. Trying again…'}
            time.sleep(2)
        finally:
            if fd is not None:
                os.close(fd)


if __name__ == '__main__':
    try:
        for item in stream():
            print(item.get('say') or item['r'], flush=True)
    except KeyboardInterrupt:
        pass
