// Audio analysis: beat tracking (signal processing) + mood/danceability (neural nets).
// Shared by index.html and test.html. Needs the global `tf` (TensorFlow.js 3.x script tag).
import { EssentiaWASM } from 'https://cdn.jsdelivr.net/npm/essentia.js@0.1.3/dist/essentia-wasm.es.js';
import Essentia from 'https://cdn.jsdelivr.net/npm/essentia.js@0.1.3/dist/essentia.js-core.es.js';
import { EssentiaTFInputExtractor, TensorflowMusiCNN } from 'https://cdn.jsdelivr.net/npm/essentia.js@0.1.3/dist/essentia.js-model.es.js';

const essentia = new Essentia(EssentiaWASM);
const extractor = new EssentiaTFInputExtractor(EssentiaWASM, 'musicnn');

// [label, model folder, index of the "positive" class in the model output].
// The order differs per model (from essentia.upf.edu metadata) - do not "fix" to all 0.
export const MOODS = [
  ['happy', 'mood_happy', 0],
  ['sad', 'mood_sad', 1],
  ['relaxed', 'mood_relaxed', 1],
  ['aggressive', 'mood_aggressive', 0],
  ['danceable', 'danceability', 0],
];

const loaded = {};
async function getModel(dir) {
  if (!loaded[dir]) {
    const m = new TensorflowMusiCNN(tf, new URL(`models/${dir}/model.json`, import.meta.url).href);
    await m.initialize();
    loaded[dir] = m;
  }
  return loaded[dir];
}

// Mono + resample. Matters: Essentia expects 44.1 kHz for rhythm, 16 kHz for MusiCNN,
// but decodeAudioData often hands back 48 kHz (BPM would come out ~9% off).
export async function resample(buffer, rate) {
  const ctx = new OfflineAudioContext(1, Math.ceil(buffer.duration * rate), rate);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(ctx.destination);
  src.start();
  return (await ctx.startRendering()).getChannelData(0);
}

const repaint = () => new Promise(r => setTimeout(r, 30));

export async function analyze(buffer, status = () => {}, { mood = true } = {}) {
  status('Preparing audio...');
  await repaint();
  const s44 = await resample(buffer, 44100);

  status('Finding the beat...');
  await repaint();
  const vec = essentia.arrayToVector(s44);
  const r = essentia.RhythmExtractor2013(vec, 208, 'multifeature', 40);
  const ticks = Array.from(essentia.vectorToArray(r.ticks));
  const bpm = r.bpm, confidence = r.confidence;
  vec.delete?.();

  // Per ~23 ms window: loudness (RMS) for the visuals, brightness (zero-crossing rate)
  // so the game can put bright sounds (hi-hats, vocals) and dark ones (kicks, bass) in different lanes.
  const win = 1024, n = Math.floor(s44.length / win);
  const energy = new Float32Array(n), bright = new Float32Array(n);
  let peak = 1e-9;
  for (let i = 0; i < n; i++) {
    let sum = 0, zc = 0;
    for (let j = i * win; j < (i + 1) * win; j++) {
      sum += s44[j] * s44[j];
      if (j > i * win && (s44[j] >= 0) !== (s44[j - 1] >= 0)) zc++;
    }
    bright[i] = zc / win;
    energy[i] = Math.sqrt(sum / win);
    peak = Math.max(peak, energy[i]);
  }
  for (let i = 0; i < energy.length; i++) energy[i] /= peak;

  const base = { bpm, confidence, ticks, energy, bright, energyRate: 44100 / win, duration: buffer.duration };
  if (!mood) { status(''); return base; }

  status('Listening for mood (neural networks)...');
  await repaint();
  // ponytail: mood from one 30 s chunk around the middle of the song; average whole song if it misjudges.
  const s16 = await resample(buffer, 16000);
  const mid = Math.floor(s16.length / 2), half = 15 * 16000;
  const chunk = s16.slice(Math.max(0, mid - half), Math.min(s16.length, mid + half));
  const feats = extractor.computeFrameWise(chunk, 256);
  const moods = {};
  for (const [label, dir, idx] of MOODS) {
    status(`Listening for mood: ${label}...`);
    await repaint();
    const preds = await (await getModel(dir)).predict(feats, true);
    moods[label] = preds.reduce((a, p) => a + p[idx], 0) / preds.length;
  }
  status('');
  return { ...base, moods };
}
