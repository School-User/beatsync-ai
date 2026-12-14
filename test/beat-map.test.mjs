import assert from 'node:assert/strict';
import { mapGrid, activeSegment, realign } from '../beat-map.js';
import { beatGrid, gridChart } from '../youtube-beats.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} should be near ${b}`);
const gaps = ticks => ticks.slice(1).map((t, i) => t - ticks[i]);

// One segment matches the existing constant-tempo grid.
for (const [bpm, anchor] of [[120, 2.25], [97.3, 41.7], [300, 0], [30, 1.9]]) {
  const a = mapGrid([{ start: 0, bpm, anchor }], 60).ticks, b = beatGrid(bpm, anchor, 60).ticks;
  assert.equal(a.length, b.length);
  a.forEach((t, i) => near(t, b[i]));
}

// Tempo change, with the new anchor on the boundary.
const map = [{ start: 0, bpm: 120, anchor: 0 }, { start: 10, bpm: 90, anchor: 10 }];
const grid = mapGrid(map, 20);
assert.equal(grid.ticks.length, 20 + 15);
assert.equal(grid.ticks.filter(t => Math.abs(t - 10) < 0.01).length, 1);
gaps(grid.ticks).forEach((g, i) => near(g, i < 20 ? 0.5 : 2 / 3));

// Hard half-beats sit midway between beats in both tempos, and stay in order.
const hard = gridChart(grid, 'hard');
assert.ok(hard.every((n, i) => !i || n.t > hard[i - 1].t));
const halves = hard.map(n => n.t).filter(t => !grid.ticks.includes(t));
assert.ok(halves.some(t => t < 10) && halves.some(t => t > 10));
for (const t of halves) {
  const i = grid.ticks.findLastIndex(b => b < t);
  near(t - grid.ticks[i], grid.ticks[i + 1] - t);
}

// An old beat just before the boundary does not double the new first beat.
const close = mapGrid([{ start: 0, bpm: 120, anchor: 0 }, { start: 10.03, bpm: 126, anchor: 10.03 }], 20).ticks;
assert.ok(!close.includes(10));
assert.ok(Math.min(...gaps(close)) > 0.23);

// Segments past the end add nothing; float error does not lose or repeat boundary beats.
assert.deepEqual(mapGrid([map[0], { start: 30, bpm: 90, anchor: 30 }], 10).ticks, mapGrid([map[0]], 10).ticks);
const split = mapGrid([{ start: 0, bpm: 100, anchor: 0 }, { start: 0.6 * 7, bpm: 100, anchor: 0 }], 30).ticks;
assert.equal(split.length, 50);
gaps(split).forEach(g => near(g, 0.6));

// Seeks either side of a boundary pick the right tempo.
assert.deepEqual([-0.2, 0, 9.999, 10, 500].map(t => activeSegment(map, t)), [0, 0, 0, 1, 1]);

// Realign shifts only the active segment by at most half a beat, and keeps its BPM.
const before = structuredClone(map);
for (const [time, active] of [[4.1, 0], [3.9, 0], [14.2, 1], [10.01, 1]]) {
  const next = realign(map, time);
  assert.deepEqual(map, before);
  assert.deepEqual(next[1 - active], map[1 - active]);
  assert.equal(next[active].bpm, map[active].bpm);
  assert.equal(next[active].start, map[active].start);
  const step = 60 / map[active].bpm;
  assert.ok(Math.abs(next[active].anchor - map[active].anchor) <= step / 2 + 1e-9);
  assert.ok(mapGrid(next, 20).ticks.some(t => Math.abs(t - time) < 1e-6));
}
near(realign(map, 4.1)[0].anchor, 0.1);
near(realign(map, 3.9)[0].anchor, -0.1);

// Saved or shared data may be damaged.
for (const bad of [null, [], [null], [{ start: 1, bpm: 120, anchor: 0 }], [map[0], map[0]], [map[0], null],
  [{ start: 0, bpm: 0, anchor: 0 }], [{ start: 0, bpm: '120', anchor: 0 }], [{ start: 0, bpm: 120, anchor: NaN }]]) {
  for (const run of [() => mapGrid(bad, 10), () => activeSegment(bad, 0), () => realign(bad, 0)]) assert.throws(run, /Beat map/);
}
for (const d of [0, NaN, Infinity]) assert.throws(() => mapGrid(map, d));
assert.throws(() => realign(map, NaN));
console.log('Beat map tests PASS');
