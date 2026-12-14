import { bindTrack } from './track.js';
import { createStage } from './stage.js';
import { bindHead } from './head.js';
import { createSpatial } from './spatial.js';

const $ = id => document.getElementById(id);
const audio = $('audio');
const spatial = createSpatial(audio);
// The 3D sound arrives a little late, so the lights and game wait for it.
const clock = {
  get currentTime() { return Math.max(0, audio.currentTime - (audio.ended ? 0 : spatial.delay())); },
  get paused() { return audio.paused; },
  get ended() { return audio.ended; },
  get seeking() { return audio.seeking; },
};
const stage = createStage(clock, () => {
  audio.currentTime = 0;
  return audio.play();
});
let A = null;
audio.addEventListener('seeked', stage.resetGame);
audio.addEventListener('play', () => { if (audio.currentTime < 0.5) stage.resetGame(); });

let demo;
const load = bindTrack($('file'), audio, {
  status: message => ($('status').textContent = message),
  cancel: $('cancel'),
  reset(file) {
    $('filename').textContent = file.name;
    A = null;
    $('results').style.display = 'none';
    $('real').value = '';
    audio.hidden = true;
    stage.setTrack(null);
  },
  ready(beats) {
    A = beats;
    $('results').style.display = 'grid';
    $('bpm').textContent = A.bpm.toFixed(1);
    const preset = beats === demo?.score;
    $('demo-info').hidden = !preset;
    $('compare').hidden = $('tracker').hidden = $('mood-title').hidden = preset;
    $('conf').textContent = A.confidence?.toFixed(2) ?? '–';
    if (preset) {
      $('moods').innerHTML = '<strong>Play the demo</strong><p>Choose Rhythm game or Light show, then press play.</p><p class="note">The demo uses its own beat chart and default colors. Choose Analyze demo with AI for mood scores and a new chart.</p>';
    } else {
      $('moods').textContent = 'You can start playing while the models run.';
    }
    updateError();
    audio.hidden = false;
    stage.setTrack(A);
  },
  moods(scores) {
    A.moods = scores;
    if (!scores) {
      $('moods').textContent = 'Using the default light color.';
      return;
    }
    $('moods').innerHTML = Object.entries(scores).map(([k, v]) =>
      `<div class="bar"><span>${k}</span><div><i style="width:${v * 100}%"></i></div><span>${Math.round(v * 100)}%</span></div>`).join('');
  },
});

// BPM accuracy test: compare with the song's real BPM.
function updateError() {
  const real = parseFloat($('real').value);
  if (!A || !real) return ($('err').textContent = '');
  const pct = Math.round((A.bpm - real) / real * 1000) / 10;
  // Beat trackers often lock onto half or double tempo, which still "feels" right.
  const octave = [0.5, 2].some(m => Math.abs(A.bpm * m - real) / real < 0.04) ? ' (half/double tempo)' : '';
  $('err').textContent = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% off${octave}`;
}
$('real').addEventListener('input', updateError);

// Prepare once in the background. Never replace an uploaded track until
// the user chooses the sample. Once ready, the demo works without a network.
const synth = new Worker(new URL('./demo-track.js', import.meta.url), { type: 'module' });
synth.onmessage = ({ data }) => {
  demo = data;
  synth.terminate();
  $('demo').disabled = false;
  $('demo').textContent = 'Try demo';
  if (location.hash === '#demo' && !$('file').files.length) $('demo').click();
};
synth.onerror = () => {
  synth.terminate();
  $('demo').textContent = 'Demo unavailable';
};
synth.postMessage('prepare');
$('demo').onclick = () => {
  $('file').value = '';
  load(demo.file, { preset: demo.score });
};
$('analyze-demo').onclick = () => {
  load(demo.file, { fallback: demo.score });
  $('real').value = demo.score.bpm;
};

bindHead($('face'), spatial, stage.look, { sensor: false });
