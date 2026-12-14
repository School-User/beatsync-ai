// Beat maps with tempo changes. segments: [{ start, bpm, anchor }], sorted, in seconds.
// A segment runs from its start until the next one's start. anchor is the absolute
// time of any beat on its grid, and may fall outside the segment.
const EPS = 1e-6;   // keeps float error from moving a beat across a boundary

function check(segments) {
  if (!Array.isArray(segments) || !segments.length || segments[0]?.start !== 0
      || !segments.every((s, i) => s && Number.isFinite(s.start) && Number.isFinite(s.anchor)
        && Number.isFinite(s.bpm) && s.bpm >= 30 && s.bpm <= 300
        && (!i || s.start > segments[i - 1].start))) {
    throw new Error('Beat map needs ordered segments starting at 0 with tempos from 30 to 300 BPM.');
  }
}

// Index of the segment playing at time. Times before 0 use the first segment.
export function activeSegment(segments, time) {
  check(segments);
  if (!Number.isFinite(time)) throw new Error('Beat map needs a valid time.');
  return Math.max(0, segments.findLastIndex(s => s.start <= time));
}

// bpm in the result is the first segment's; use activeSegment for the current tempo.
export function mapGrid(segments, duration) {
  check(segments);
  if (!(duration > 0 && duration <= 12 * 3600)) throw new Error('Use a recorded video up to 12 hours long.');
  const ticks = [];
  segments.forEach(({ start, bpm, anchor }, n) => {
    const step = 60 / bpm;
    const end = Math.min(duration, segments[n + 1]?.start ?? duration);
    let phase = ((anchor - start) % step + step) % step;
    if (step - phase < EPS) phase = 0;
    const first = start + phase;
    if (first >= end - EPS) return;
    // The new tempo wins at a boundary: drop an old beat that would nearly double its first one.
    const closest = Math.min(step, 60 / (segments[n - 1]?.bpm ?? bpm)) / 2;
    while (ticks.length && first - ticks.at(-1) < closest - EPS) ticks.pop();
    for (let i = 0; first + i * step < end - EPS; i++) ticks.push(first + i * step);
  });
  return { ticks, bpm: segments[0].bpm, duration };
}

// Shift the active segment by at most half a beat so its closest beat lands on time.
export function realign(segments, time) {
  const active = activeSegment(segments, time);
  return segments.map((s, i) => {
    if (i !== active) return { ...s };
    const step = 60 / s.bpm;
    const beats = (time - s.anchor) / step;
    return { ...s, anchor: s.anchor + (beats - Math.round(beats)) * step };
  });
}
