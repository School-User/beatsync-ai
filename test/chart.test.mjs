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
console.log('chart tests PASS', { easy: easy.length, normal: normal.length, hard: hard.length });
