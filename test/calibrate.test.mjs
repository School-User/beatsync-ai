import assert from 'node:assert/strict';
import { CLICK_GAP, tapDelay } from '../calibrate.js';

const taps = (ms, n = 12) => Array.from({ length: n }, (_, i) => 5 + i * CLICK_GAP + ms / 1000);
for (const ms of [0, 85, -40, 320, -450, -500, 499, 500]) assert.equal(tapDelay(taps(ms), 5).ms, ms);
assert.ok(Object.is(tapDelay(taps(-0.2), 5).ms, 0));
assert.equal(tapDelay(taps(80, 7), 5), null);                         // 2 warm-up + 5 taps
assert.equal(tapDelay([], 5), null);
assert.equal(tapDelay(Array(20).fill(8), 5), null);                   // one click counts once
const steady = taps(80);
assert.equal(tapDelay([...steady, 5 + 4 * CLICK_GAP + 0.3, 2, 40], 5).ms, 80);            // extra taps
assert.equal(tapDelay(steady.map((t, i) => i === 6 ? t + 0.3 : t), 5).ms, 80);   // one bad tap
assert.ok(tapDelay(steady, 5).spread < 1);
assert.ok(tapDelay(steady.map((t, i) => t + (i % 2 ? 0.15 : -0.15)), 5).spread > 100);
console.log('Calibration tests PASS');
