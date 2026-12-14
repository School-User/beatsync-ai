import assert from 'node:assert/strict';
import { parseLink, tapTempo, beatGrid, gridChart } from '../youtube-beats.js';

const id = 'ab1-XC23_45';
for (const link of [
  `https://music.youtube.com/watch?v=${id}&list=RD123&si=tracking`,
  `https://www.youtube.com/watch?t=10&v=${id}`,
  `https://youtu.be/${id}?si=tracking`,
  `https://youtube.com/shorts/${id}`,
]) assert.deepEqual(parseLink(link), { videoId: id });
assert.deepEqual(parseLink('https://music.youtube.com/playlist?list=PL_12-3&si=extra'), { list: 'PL_12-3' });
for (const invalid of [
  'text', 'https://music.youtube.com/watch', 'https://music.youtube.com/playlist?list=',
  'https://youtube.com/playlist?list=a%26autoplay=1', `https://youtu.be/${id}/extra`,
  `https://youtube.com.example.org/watch?v=${id}`, `https://example.org@youtube.com/watch?v=${id}`,
  `javascript:alert(1)`, 'https://open.spotify.com/track/abc',
]) assert.equal(parseLink(invalid), null);

assert.equal(tapTempo([0, 0.5, 1]), null);
assert.equal(tapTempo([0, 0.1, 0.2, 0.3]), null);
assert.deepEqual(tapTempo([0.25, 0.75, 1.25, 1.75]), { bpm: 120, anchor: 1.75 });
const taps = Array.from({ length: 12 }, (_, i) => 5 + 60 * i / 90 + (i % 2 ? 0.015 : -0.015));
assert.ok(Math.abs(tapTempo(taps).bpm - 90) < 0.5);
const grid = beatGrid(120, 2.25, 10);
assert.equal(grid.ticks[0], 0.25);
assert.equal(grid.ticks.at(-1), 9.75);
for (const bad of [NaN, Infinity, -1, 0, 301]) assert.throws(() => beatGrid(bad, 0, 30));
assert.throws(() => beatGrid(120, 0, Infinity));
for (const [level, length] of [['easy', 10], ['normal', 20], ['hard', 29]]) {
  const notes = gridChart(grid, level);
  assert.equal(notes.length, length);
  assert.equal(new Set(notes.map(n => n.lane)).size, 5);
  assert.ok(notes.every((n, i) => !i || n.t > notes[i - 1].t));
}
console.log('YouTube link, tap tempo and chart tests PASS');
