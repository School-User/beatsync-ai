// node test/chart.test.mjs : checks the note chart builder.
import assert from 'node:assert/strict';
import { makeChart, LANES } from '../game.js';

const rate = 43, secs = 60, n = rate * secs;
const ticks = Array.from({ length: 100 }, (_, i) => 0.5 + i * 0.5);           // 120 BPM
const energy = new Float32Array(n).map((_, i) => (i % 21 < 10 ? 1 : 0.2));    // loud then quiet halves of beats
const bright = new Float32Array(n).map((_, i) => (i * 7919) % 97 / 97);       // varied brightness
const A = { ticks, energy, bright, energyRate: rate };

const easy = makeChart(A, 'easy'), normal = makeChart(A, 'normal'), hard = makeChart(A, 'hard');
assert.equal(normal.length, ticks.length);
assert.equal(easy.length, Math.ceil(ticks.length / 2));
assert.ok(hard.length > normal.length && hard.length < ticks.length * 2, `hard=${hard.length}`);
for (const c of [easy, normal, hard]) {
  for (let i = 1; i < c.length; i++) assert.ok(c[i].t > c[i - 1].t, 'sorted, no duplicate times');
  const used = new Set(c.map(x => x.lane));
  assert.equal(used.size, LANES, 'all lanes used');
  assert.ok(c.every(x => Number.isInteger(x.lane) && x.lane >= 0 && x.lane < LANES));
  for (let i = 3; i < c.length; i++)
    assert.ok(!(c[i].lane === c[i - 1].lane && c[i].lane === c[i - 2].lane && c[i].lane === c[i - 3].lane), 'max 3 in a row');
}
// brightness ordering: the brightest note should be in a higher lane than the darkest
const flat = { ...A, bright: new Float32Array(n).map((_, i) => i / n) };     // brightness rises over the song
const rising = makeChart(flat, 'normal');
assert.ok(rising[0].lane <= 1 && rising.at(-1).lane >= LANES - 2, `${rising[0].lane} .. ${rising.at(-1).lane}`);
for (let i = 1; i < rising.length; i++) assert.ok(Math.abs(rising[i].lane - rising[i - 1].lane) <= 1, 'smooth song -> no lane jumps');
// game: seeking skips earlier notes without counting misses; hits score
import { Game } from '../game.js';
const gm = new Game(normal);
gm.skipTo(10); gm.update(10);
assert.equal(gm.counts.miss, 0, 'seek is not a miss');
const nx = gm.notes.find(x => !x.done);
gm.press(nx.lane, nx.t + 0.01); assert.equal(gm.counts.perfect, 1);
gm.press((nx.lane + 1) % LANES, nx.t + 0.01); assert.equal(gm.combo, 0, 'wrong lane breaks combo');
gm.update(nx.t + 5); assert.ok(gm.counts.miss > 0, 'unplayed notes become misses');

// Exact edges, including fractional timestamps affected by floating point.
for (const [dt, expected] of [[-0.1, 'good'], [-0.045, 'perfect'], [0.045, 'perfect'], [0.1, 'good']]) {
  const game = new Game([{ t: 3.7, lane: 1 }]);
  game.press(1, 3.7 + dt);
  assert.equal(game.notes[0].done, expected);
  if (expected === 'good') assert.equal(game.flash.text, dt < 0 ? 'EARLY' : 'LATE');
}
const run = new Game([0.5, 1, 2, 2.95, 4].map(t => ({ t, lane: 0 })));
run.press(0, 0.5);
run.press(0, 2);
assert.equal(run.combo, 1, 'a missed note between key presses ends the combo even without a draw');
run.finish(3);
assert.deepEqual(run.counts, { perfect: 2, good: 0, miss: 2 });
assert.equal(run.skipped, 0, 'notes after the end are not a seek');
assert.equal(run.notes.at(-1).done, 'outside');
assert.ok(gm.skipped > 0, 'real seeks still count as practice');
assert.equal(run.grade, 'C');
run.press(0, 4);
run.finish(4);
assert.equal(run.score, 200, 'results freeze when the track ends');
const perfect = new Game(normal);
for (const n of normal) perfect.press(n.lane, n.t);
perfect.finish(60);
assert.equal(perfect.grade, 'S');
assert.equal(perfect.maxCombo, normal.length);
assert.equal(perfect.mult, 4);
console.log('chart tests PASS', { easy: easy.length, normal: normal.length, hard: hard.length });
