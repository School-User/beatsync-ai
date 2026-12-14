// node test/beats.test.mjs
import assert from 'node:assert/strict';
import { lastTick, beatPhase, syncRate, beatFold, phaseShift, driftRate, markerShift } from '../beats.js';
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
const grid = (start, step, n) => Array.from({ length: n }, (_, i) => start + i * step);

const T = grid(1, 0.5, 20);
assert.equal(lastTick(T, 0.5), -1); assert.equal(lastTick(T, 1), 0); assert.equal(lastTick(T, 1.74), 1);
near(beatPhase(T, 1.25), 0.5); assert.equal(beatPhase(T, 0), null);

near(syncRate(128, 1, 124), 128 / 124);           // normal
near(syncRate(126, 1, 63), 1);                    // B read at half tempo -> fold, not 2x speed
near(syncRate(87.8, 1, 175), 87.8 * 2 / 175);     // B read at double tempo
assert.equal(syncRate(128, 1, 100), null);        // 28% apart: out of +-16% range
near(syncRate(120, 1.05, 126), 1);                // A already sped up
for (const invalid of [0, -1, NaN, Infinity]) {
  assert.equal(syncRate(invalid, 1, 120), null);
  assert.equal(syncRate(120, 1, invalid), null);
}

const A = grid(0, 0.5, 40), B = grid(0.1, 0.5, 40);   // B's beats are 0.1 s later
const tA = 5.0, tB = 5.0;
const s = phaseShift(A, tA, B, tB);
near(beatPhase(A, tA), beatPhase(B, tB + s));           // after shifting, phases match
assert.ok(Math.abs(s) <= 0.25 + 1e-9, 'smallest shift');

// Half/double tempo: whatever the starting point, one shift must line the beats up for good.
for (const [stepB, fold] of [[1, 0.5], [0.25, 2], [0.5, 1]]) {
  assert.equal(beatFold(120, 1, 60 / stepB, 1), fold);
  const slow = grid(0.1, stepB, 200);
  for (let t = 5; t < 8; t += 0.07) {
    const shift = phaseShift(A, t, slow, t, fold);
    assert.ok(Math.abs(shift) <= Math.min(0.5, stepB) / 2 + 1e-9, 'smallest shift on the finer grid');
    near(phaseShift(A, t + 0.6, slow, t + shift + 0.6, fold), 0);
  }
}

// Ten minutes of SYNC: B's BPM is read 0.3% wrong and its markers are uneven, as with real songs.
const long = grid(0, 0.5, 1400), uneven = grid(0.2, 60 / 124, 1400).map((t, i) => t + 0.008 * Math.sin(i * 2.4));
const follow = correct => {
  const rate = syncRate(120, 1, 124 * 1.003);
  let b = 1, error = 0, worst = 0;
  for (let t = 1; t < 600; t += 0.25) {
    const now = phaseShift(long, t, uneven, b);
    error += (now - error) * 0.3;
    b += 0.25 * rate * (correct ? driftRate(error) : 1);
    if (t > 30) worst = Math.max(worst, Math.abs(now));
  }
  return worst;
};
assert.ok(follow(false) > 0.1, 'without correction the decks drift apart');
assert.ok(follow(true) < 0.025, `SYNC holds the beat, worst ${follow(true)}`);
assert.equal(driftRate(0.004), 1); near(driftRate(1), 1.02); near(driftRate(-1), 0.98);

// Marker correction: clicks every 0.5 s, with markers placed early or late.
const RATE = 44100, clicks = new Float32Array(RATE * 20);
for (let b = 0.25; b < 19.9; b += 0.5) for (let i = 0; i < 2000; i++) clicks[Math.round(b * RATE) + i] = Math.exp(-i / 400) * Math.sin(i);
for (const late of [0.13, -0.13, 0.07]) near(markerShift(clicks, RATE, grid(0.25 + late, 0.5, 39)), -late, 0.02);
assert.equal(markerShift(new Float32Array(RATE * 5), RATE, grid(0, 0.5, 10)), 0);                 // silence
assert.equal(markerShift(new Float32Array(RATE * 5).map((_, i) => Math.sin(i / 3)), RATE, grid(0.2, 0.5, 9)), 0);   // steady tone
console.log('beats tests PASS');
