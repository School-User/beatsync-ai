"""Write kick-drum click tracks at known tempos for test.html (no sound is played)."""
import math, struct, wave, os
RATE = 44100
for bpm in (90, 120):
    n = RATE * 30
    data = [0.0] * n
    step = 60 / bpm
    b = 0
    while b * step * RATE < n:
        s0 = int(b * step * RATE)
        for k in range(int(0.12 * RATE)):            # 120 ms kick: falling pitch + decay
            if s0 + k >= n: break
            t = k / RATE
            data[s0 + k] += 0.9 * math.exp(-t * 30) * math.sin(2 * math.pi * (50 + 100 * math.exp(-t * 40)) * t)
        b += 1
    path = os.path.join(os.path.dirname(__file__), f"click{bpm}.wav")
    with wave.open(path, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE)
        w.writeframes(b"".join(struct.pack("<h", int(max(-1, min(1, x)) * 32767)) for x in data))
    print(path)
