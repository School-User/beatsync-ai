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

// How many deck B beats play per deck A beat once B runs at the synced rate: 1, or a power of
// two when one song was read at half or double tempo.
export function beatFold(bpmA, rateA, bpmB, rateB) {
  return 2 ** Math.round(Math.log2(bpmB * rateB / (bpmA * rateA)));
}

// Seconds (song time) to move deck B so its beats line up with deck A's, by the smallest shift.
// Uses the finer of the two beat grids, so every beat of the slower one lands on a beat.
export function phaseShift(ticksA, tA, ticksB, tB, fold = 1) {
  const pa = beatPhase(ticksA, tA), pb = beatPhase(ticksB, tB);
  if (pa === null || pb === null) return 0;
  const i = lastTick(ticksB, tB);
  const gap = (ticksB[i + 1] - ticksB[i]) * Math.min(1, fold);
  const d = pa * Math.max(1, fold) - pb * Math.max(1, 1 / fold);
  return (d - Math.round(d)) * gap;
}

// Speed factor that closes a beat error over about two seconds. Capped at 2% so it is hard to
// hear, and 1 for errors too small to notice.
export function driftRate(error) {
  return Math.abs(error) < 0.005 ? 1 : 1 + Math.max(-0.02, Math.min(0.02, error / 2));
}

// The beat tracker can place every marker early or late by the same amount. Find the one shift,
// in seconds, that puts the markers where sounds actually start. Returns 0 unless a shift is
// clearly better, so songs with soft or busy beats keep the tracker's timing.
export function markerShift(samples, rate, ticks) {
  const HOP = 256, REACH = 0.15, CLEARLY = 1.5;
  const n = Math.floor(samples.length / HOP), level = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = i * HOP; j < (i + 1) * HOP; j++) sum += samples[j] * samples[j];
    level[i] = Math.log1p(1000 * sum / HOP);
  }
  const rise = i => (i > 0 && i < n ? Math.max(0, level[i] - level[i - 1]) : 0);
  const reach = Math.round(REACH * rate / HOP);
  const at = ticks.map(t => Math.round(t * rate / HOP));
  const raw = k => at.reduce((s, i) => s + rise(i + k), 0);
  const scores = [];
  for (let k = -reach - 2; k <= reach + 2; k++) scores.push(raw(k));
  // Markers are uneven by a few ms, so count neighbouring steps together.
  const score = k => { const c = k + reach + 2; return scores[c - 2] + scores[c - 1] + scores[c] + scores[c + 1] + scores[c + 2]; };
  let best = 0;
  for (let k = -reach; k <= reach; k++) if (score(k) > score(best)) best = k;
  return score(best) > CLEARLY * score(0) ? best * HOP / rate : 0;
}
