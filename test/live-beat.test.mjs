import assert from 'node:assert/strict';
import { LiveBeat } from '../live-beat.js';

let seed = 1;
const noise = () => ((seed = seed * 16807 % 2147483647) / 2147483647 - 0.5);
// A drum hit every beat over steady noise, seen through an uneven frame rate.
function listen(bpm, { fps = 60, seconds = 20, loud = 0.5, rough = 0.02 } = {}) {
  const live = new LiveBeat(), beats = [];
  for (let t = 100; t < 100 + seconds; t += (1 + 0.3 * noise()) / fps) {
    const since = (t - 100.2) % (60 / bpm);
    const level = 0.3 + (t > 100.2 ? loud * Math.exp(-since * 9) : 0) + rough * noise();
    if (live.push(t, bpm ? level : 0.3 + rough * noise())) beats.push(t);
  }
  return { bpm: live.bpm, beats };
}
for (const bpm of [80, 96, 120, 128, 150, 174]) for (const fps of [30, 60, 144]) {
  const r = listen(bpm, { fps });
  // Very fast songs may read at half tempo, which looks the same in the light show.
  assert.ok(Math.abs(r.bpm - bpm) < 2.5 || (bpm > 160 && Math.abs(r.bpm * 2 - bpm) < 2.5), `${bpm} BPM at ${fps} fps read as ${r.bpm}`);
  assert.ok(Math.abs(r.beats.length - 19.8 * bpm / 60) <= 2, `${bpm} BPM: ${r.beats.length} beats`);
}
assert.ok(Math.abs(listen(120, { loud: 0.15 }).bpm - 120) < 2.5, 'quiet music');
const quiet = listen(0);
assert.deepEqual([quiet.bpm, quiet.beats.length], [null, 0]);    // room noise is not a beat
const gap = new LiveBeat();                                        // a hidden tab pauses frames
gap.push(1, 0.2); gap.push(500, 0.9); gap.push(500.02, 0.9);
assert.equal(gap.bpm, null);
console.log('Live beat tests PASS');
