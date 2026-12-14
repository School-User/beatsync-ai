"""Run with the PyTorch Python: live splitting gives the song back, delayed and without joins. No GPU or sound needed."""
import sys
from pathlib import Path

import torch

sys.path.insert(0, str(Path(__file__).parent.parent))
import surround as s

names, window = ['drums', 'bass', 'other', 'vocals'], int(7.8 * s.RATE)
time = torch.arange(s.HOP * 30) / s.RATE
song = torch.stack([torch.sin(440 * 6.28318 * time), torch.sin(330 * 6.28318 * time)]) * 0.3
place, calls = [0], [0]


def read(n):
    place[0] += n
    return song[:, place[0] - n:place[0]] if place[0] <= song.shape[1] else None


def separate(sound):                                     # a bad model that changes its mind every time
    calls[0] += 1
    share = 0.2 + 0.1 * (calls[0] % 2)
    return torch.stack([sound * share, sound * 0.2, sound * 0.1, sound * share])


out = torch.cat(list(s.live_parts(read, separate, names, window)), 1)
late = s.AHEAD + s.BLEND                                 # the half second spent collecting is not counted here
left = out[0] + out[2] + out[3] + out[4]                 # bass is made mono, so compare the sum of both sides
right = out[1] + out[2] + out[3] + out[5]
assert out.shape == (6, song.shape[1])
assert (left + right)[late:].sub(song.sum(0)[:-late]).abs().max() < 1e-4, 'The song came back changed'
assert out[0, s.RATE * 2:].diff(n=2).abs().max() < 2 * song[0].diff(n=2).abs().max(), 'A join clicks'
print('Live split PASS')
