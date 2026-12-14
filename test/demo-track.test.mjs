import assert from 'node:assert/strict';
import { demoTrack } from '../demo-track.js';
import { makeChart, LANES } from '../game.js';

const { file, score } = demoTrack();
const wav = new DataView(await file.arrayBuffer());
assert.equal(file.type, 'audio/wav');
assert.equal(wav.getUint32(0), 0x52494646); // RIFF
assert.equal(wav.getUint32(8), 0x57415645); // WAVE
assert.equal(wav.getUint32(24, true), 24000);
assert.equal(wav.getUint32(40, true), 18 * 24000 * 2);
assert.equal(file.size, 44 + 18 * 24000 * 2);
assert.equal(score.bpm, 120);
assert.equal(score.duration, 18);
assert.deepEqual(score.ticks, Array.from({length: 32}, (_, i) => 1 + i / 2));
for (const prop of [score.energy, score.bright]) {
  assert.equal(prop.length, score.duration * score.energyRate);
  assert(prop.every(x => x >= 0 && x <= 1));
}
for (const t of score.ticks) {
  assert(score.energy[t * score.energyRate] > 0.3, 'kick lands on the beat');
}
for (const level of ['easy', 'normal', 'hard']) {
  const notes = makeChart(score, level);
  assert.equal(new Set(notes.map(n => n.lane)).size, LANES);
  assert(notes.every(n => n.t < score.duration));
  if (level === 'hard') assert(notes.length > 32);
  else assert.equal(notes.length, level === 'easy' ? 16 : 32);
}

for (const [deck, bpm] of [['A', 120], ['B', 128]]) {
  const loop = demoTrack(deck);
  const { ticks, duration } = loop.score;
  assert.equal(loop.score.bpm, bpm);
  assert.equal(duration, 32 * 60 / bpm);
  assert.equal(ticks[0], 0);
  assert.equal(ticks.at(-1) + 60 / bpm, duration);
  assert.equal(loop.file.size, 44 + 24000 * duration * 2);
}
