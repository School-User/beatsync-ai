import assert from 'node:assert/strict';
import { chartHash, readHash, loadChart, storeChart, loadDelay, storeDelay, validChart, MAX_SECTIONS } from '../charts.js';

const id = 'ab1-XC23_45', other = 'bc2-XC23_45';
const song = { offset: -60, segments: [{ start: 0, anchor: -0.25, bpm: 115.5 }, { start: 12, anchor: 12.1, bpm: 90 }] };
const hash = chartHash(id, { ...song, delay: 125, file: 'private.wav' });
assert.deepEqual(readHash(hash), { id, chart: song });
assert(!hash.includes('private') && !hash.includes('125'));
for (const invalid of ['#chart=%%%','#chart=[]','#chart=[1,"wrong",0,[]]','#chart='+'x'.repeat(10001)]) {
  assert.equal(readHash(invalid), null);
}
for (const segments of [[], [null], [song.segments[1]], [{start:0,bpm:Infinity,anchor:0}],
  [{start:0,bpm:120,anchor:'2'}], Array(MAX_SECTIONS + 1).fill(song.segments[0])]) {
  assert.equal(validChart({ offset: 0, segments }), false);
}
assert.equal(validChart({ ...song, offset: NaN }), false);
assert.throws(() => chartHash('../bad', song));
Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Storage unavailable'); } });
assert.equal(storeChart(id, song), false);
assert.equal(loadChart(id), null);
const data = new Map();
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: key => data.get(key) ?? null,
  setItem: (key, value) => data.set(key, value),
  removeItem: key => data.delete(key),
} });
assert.ok(storeDelay(130));
assert.ok(storeChart(id, song));
assert.ok(storeChart(other, { ...song, offset: 120 }));
assert.deepEqual(loadChart(id), song);
assert.ok(storeChart(id, null));
assert.equal(loadChart(id), null);
assert.equal(loadChart(other).offset, 120);
assert.equal(loadDelay(), 130);
for (const key of data.keys()) data.set(key, 'bad');
assert.equal(loadChart(other), null);
assert.equal(loadDelay(), 0);
console.log('Storage and sharing tests PASS');
