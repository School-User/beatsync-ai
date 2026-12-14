import struct
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import head


def item(tag, value, size):
    return bytes([tag | {1: 1, 2: 2, 4: 3}[size]]) + (value & (1 << size * 8) - 1).to_bytes(size, 'little')


# Laid out like the example in Android's head tracker specification.
DESC = b''.join([
    item(0x04, 0x20, 1), item(0x08, 0xE1, 1), item(0xA0, 1, 1),
    item(0x84, 2, 1), item(0x08, 0x0308, 2), item(0x14, 0, 1), item(0x24, 255, 2), item(0x74, 8, 1), item(0x94, 23, 1), item(0xB0, 3, 1),
    item(0x84, 1, 1), item(0x08, 0x0316, 2), item(0x24, 1, 1), item(0x74, 1, 1), item(0x94, 1, 1), item(0xA0, 2, 1),
    item(0x08, 0x0840, 2), item(0x08, 0x0841, 2), item(0xB0, 0, 1), b'\xc0',
    item(0x08, 0x0319, 2), item(0xA0, 2, 1), item(0x08, 0x0855, 2), item(0x08, 0x0851, 2), item(0xB0, 0, 1), b'\xc0',
    item(0x08, 0x030E, 2), item(0x24, 63, 1), item(0x34, 10, 1), item(0x44, 100, 1), item(0x54, 13, 1), item(0x74, 6, 1), item(0xB0, 2, 1),
    item(0x08, 0x0544, 2), item(0x14, -32767, 2), item(0x24, 32767, 2), item(0x34, -314159265, 4), item(0x44, 314159265, 4),
    item(0x54, 8, 1), item(0x74, 16, 1), item(0x94, 3, 1), item(0x80, 2, 1),
    item(0x08, 0x0545, 2), item(0x80, 2, 1),
    item(0x08, 0x0546, 2), item(0x14, 0, 1), item(0x24, 255, 2), item(0x34, 0, 1), item(0x44, 255, 2), item(0x74, 8, 1), item(0x94, 1, 1), item(0x80, 2, 1),
    b'\xc0'])
MARK = b'#AndroidHeadTracker#1.0'


class HeadTracker(unittest.TestCase):
    def test_reads_rotation_and_switches_on(self):
        tracker, fields = head.parse(DESC)
        self.assertTrue(tracker)
        self.assertEqual(head.length(fields, 'feature', 2), 24)
        body = struct.pack('<6hB', 32767, 0, -16384, 1, 2, 3, 9)
        x, y, z = head.values(head.find(fields, 'input', head.ROTATION), body)
        self.assertAlmostEqual(x, 3.14159265)
        self.assertAlmostEqual(y, 0)
        self.assertAlmostEqual(z, -1.5708, 3)
        # all events = bit 0, full power = bit 1, 20 ms = 7 of 63 in the six bits above
        self.assertEqual(head.switch_on(fields, 1, b'\0'), bytes([1 | 2 | 7 << 2]))

    def test_ignores_other_devices(self):
        self.assertFalse(head.parse(b'\x05\x01\x09\x06\xa1\x01\xc0')[0])     # a keyboard


if __name__ == '__main__':
    unittest.main()
