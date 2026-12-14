// Pure beat math shared by the game page and DJ mode (tested in test/beats.test.mjs).

// Index of the last tick at or before t (binary search), -1 if none.
export function lastTick(ticks, t) {
  let lo = 0, hi = ticks.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (ticks[mid] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

// Where we are inside the current beat: [0, 1). Uses the real gap between neighbouring ticks.
export function beatPhase(ticks, t) {
  const i = lastTick(ticks, t);
  if (i < 0 || i >= ticks.length - 1) return null;
  return (t - ticks[i]) / (ticks[i + 1] - ticks[i]);
}

// Playback rate for deck B so its tempo matches deck A. Beat trackers often report half or
// double tempo, so fold the ratio by x2 / x0.5 toward 1. Returns null if it can't fit the slider.
export function syncRate(bpmA, rateA, bpmB, range = 0.16) {
  let r = bpmA * rateA / bpmB;
  if (!Number.isFinite(r) || r <= 0) return null;
  while (r > Math.SQRT2) r /= 2;
  while (r < Math.SQRT1_2) r *= 2;
  return Math.abs(r - 1) <= range + 1e-9 ? r : null;
}

// Seconds (song time) to move deck B so its beats line up with deck A's: smallest shift, in (-0.5, 0.5] beat.
export function phaseShift(ticksA, tA, ticksB, tB) {
  const pa = beatPhase(ticksA, tA), pb = beatPhase(ticksB, tB);
  if (pa === null || pb === null) return 0;
  let d = pa - pb;
  if (d > 0.5) d -= 1;
  if (d <= -0.5) d += 1;
  const i = lastTick(ticksB, tB);
  return d * (ticksB[i + 1] - ticksB[i]);
}
