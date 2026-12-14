import { bindTrack } from './track.js';
import { createStage } from './stage.js';

const $ = id => document.getElementById(id);
const audio = $('audio');
const stage = createStage(audio);
let A = null;
audio.addEventListener('seeked', stage.resetGame);
audio.addEventListener('play', () => { if (audio.currentTime < 0.5) stage.resetGame(); });

bindTrack($('file'), audio, {
  status: message => ($('status').textContent = message),
  cancel: $('cancel'),
  reset() {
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
    $('conf').textContent = A.confidence.toFixed(2);
    $('moods').textContent = 'You can start playing while the models run.';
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
  const pct = (A.bpm - real) / real * 100;
  // Beat trackers often lock onto half or double tempo, which still "feels" right.
  const octave = [0.5, 2].some(m => Math.abs(A.bpm * m - real) / real < 0.04) ? ' (half/double tempo)' : '';
  $('err').textContent = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% off${octave}`;
}
$('real').addEventListener('input', updateError);
