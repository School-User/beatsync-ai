// node test/beats.test.mjs
import assert from 'node:assert/strict';
import { lastTick, beatPhase, syncRate, phaseShift } from '../beats.js';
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
console.log('beats tests PASS');
