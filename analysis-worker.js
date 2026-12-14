import { EssentiaWASM } from 'https://cdn.jsdelivr.net/npm/essentia.js@0.1.3/dist/essentia-wasm.es.js';
import Essentia from 'https://cdn.jsdelivr.net/npm/essentia.js@0.1.3/dist/essentia.js-core.es.js';
import { markerShift } from './beats.js';

// Each worker handles one track. Terminating it also releases its WASM heap.
function findBeats(s44, duration) {
  const essentia = new Essentia(EssentiaWASM);
  const vec = essentia.arrayToVector(s44);
  const r = essentia.RhythmExtractor2013(vec, 208, 'multifeature', 40);
  let ticks = Array.from(essentia.vectorToArray(r.ticks));
  const bpm = r.bpm, confidence = r.confidence;
  vec.delete();
  if (!Number.isFinite(bpm) || bpm <= 0 || ticks.length < 2) {
    throw new Error('No steady beat found. Try a longer clip with a clear rhythm.');
  }
  const shift = markerShift(s44, 44100, ticks);
  ticks = ticks.map(t => t + shift).filter(t => t >= 0 && t < duration);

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

  return { bpm, confidence, ticks, energy, bright, energyRate: 44100 / win, duration };
}

// [label, model folder, index of the "positive" class in the model output].
// The order differs per model (from essentia.upf.edu metadata) - do not "fix" to all 0.
const MOODS = [
  ['happy', 'mood_happy', 0],
  ['sad', 'mood_sad', 1],
  ['relaxed', 'mood_relaxed', 1],
  ['aggressive', 'mood_aggressive', 0],
  ['danceable', 'danceability', 0],
];

async function predictMoods(chunk) {
  // DJ mode never loads TensorFlow or the mood models.
  postMessage({ status: 'Loading mood models...' });
  const { EssentiaTFInputExtractor, TensorflowMusiCNN } = await import('https://cdn.jsdelivr.net/npm/essentia.js@0.1.3/dist/essentia.js-model.es.js');
  await import('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@3.21.0/dist/tf.min.js');
  // TF.js 3.21 WebGL polling uses window.postMessage, unavailable in a worker.
  tf.env().platform.setTimeoutCustom = self.setTimeout.bind(self);
  await tf.ready();
  const extractor = new EssentiaTFInputExtractor(EssentiaWASM, 'musicnn');
  const feats = extractor.computeFrameWise(chunk, 256);
  const moods = {};
  for (const [label, dir, idx] of MOODS) {
    postMessage({ status: `Listening for mood: ${label}...` });
    const model = new TensorflowMusiCNN(tf, new URL(`models/${dir}/model.json`, import.meta.url).href);
    await model.initialize();
    const preds = await model.predict(feats, true);
    model.dispose();
    const score = preds.reduce((a, p) => a + p[idx], 0) / preds.length;
    if (!(score >= 0 && score <= 1)) throw new Error('Invalid mood score.');
    moods[label] = score;
  }
  return moods;
}

self.onmessage = async ({ data }) => {
  try {
    const beats = findBeats(data.samples, data.duration);
    postMessage({ beats }, [beats.energy.buffer, beats.bright.buffer]);
    if (data.chunk) postMessage({ moods: await predictMoods(data.chunk) });
  } catch (err) {
    postMessage({ error: err.message || String(err) });
  }
};
