import { analyze } from './analyze.js';
import { Game, makeChart, KEYS, KEY_LABELS } from './game.js';

const $ = id => document.getElementById(id);
const audio = $('audio'), cv = $('cv'), g = cv.getContext('2d');
let A = null;          // analysis result
let mode = 'show';
let game = null;

$('file').addEventListener('change', async e => {
  const f = e.target.files[0];
  if (!f) return;
  A = null;
  $('results').style.display = 'none';
  try {
    const buf = await new AudioContext().decodeAudioData(await f.arrayBuffer());
    A = await analyze(buf, s => ($('status').textContent = s));
  } catch (err) {
    $('status').textContent = `Could not analyze that file: ${err.message || err}`;
    return;
  }
  audio.src = URL.createObjectURL(f);
  showResults();
  resetGame();
  for (const id of ['modes', 'cv', 'audio']) $(id).hidden = false;
});

function showResults() {
  $('results').style.display = 'grid';
  $('bpm').textContent = A.bpm.toFixed(1);
  $('conf').textContent = A.confidence.toFixed(2);
  $('moods').innerHTML = Object.entries(A.moods).map(([k, v]) =>
    `<div class="bar"><span>${k}</span><div><i style="width:${v * 100}%"></i></div><span>${Math.round(v * 100)}%</span></div>`).join('');
  updateError();
}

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

for (const m of ['show', 'game']) $(m).addEventListener('click', () => {
  mode = m;
  $('show').setAttribute('aria-pressed', m === 'show');
  $('game').setAttribute('aria-pressed', m === 'game');
  $('level').hidden = m !== 'game';
  cv.height = m === 'game' ? 560 : 420;
  resetGame();
});
$('level').addEventListener('change', resetGame);
audio.addEventListener('seeked', resetGame);
audio.addEventListener('play', () => { if (audio.currentTime < 0.5 || ended) resetGame(); ended = false; });
audio.addEventListener('ended', () => { ended = true; });

let ended = false;
function resetGame() {
  if (!A) return;
  game = new Game(makeChart(A, $('level').value));
  if (audio.currentTime > 0.5) game.skipTo(audio.currentTime);
  ended = false;
  $('hint').textContent = mode === 'game'
    ? `${game.notes.length} notes. Press play, then hit ${KEY_LABELS.join(' ')} (or tap the lanes) as notes reach the circles.` : '';
}

// ---- helpers ----
function lastTickBefore(t) {           // binary search: index of last tick <= t
  let lo = 0, hi = A.ticks.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (A.ticks[mid] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
function moodHue() {                    // average the mood colors on the color wheel
  const hues = { happy: 50, sad: 220, relaxed: 140, aggressive: 0, danceable: 300 };
  let x = 0, y = 0;
  for (const [k, h] of Object.entries(hues)) {
    const w = A.moods[k] ** 2;
    x += w * Math.cos(h * Math.PI / 180); y += w * Math.sin(h * Math.PI / 180);
  }
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
const energyAt = t => A.energy[Math.min(A.energy.length - 1, Math.floor(t * A.energyRate))] || 0;

// ---- game input ----
const playing = () => mode === 'game' && game && !audio.paused;
addEventListener('keydown', e => {
  const lane = KEYS.indexOf(e.code) >= 0 ? KEYS.indexOf(e.code) : ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].indexOf(e.code);
  if (lane < 0 || e.repeat || e.target.tagName === 'INPUT' || !playing()) return;
  e.preventDefault();
  game.press(lane, audio.currentTime);
});
cv.addEventListener('pointerdown', e => {
  if (!playing()) return;
  const r = cv.getBoundingClientRect();
  game.press(game.laneAt((e.clientX - r.left) * cv.width / r.width, cv.width), audio.currentTime);
});

// ---- drawing ----
function draw() {
  requestAnimationFrame(draw);
  if (!A || cv.hidden) return;
  const W = cv.width, H = cv.height, t = audio.currentTime;
  const i = lastTickBefore(t);
  const since = i >= 0 ? t - A.ticks[i] : 9;
  const pulse = audio.paused ? 0 : Math.exp(-since * 8);
  const hue = moodHue(), e = energyAt(t);

  g.fillStyle = `hsl(${hue} 60% ${4 + pulse * 10}%)`;
  g.fillRect(0, 0, W, H);

  if (mode === 'show') {
    const rings = 6;
    for (let k = 0; k < rings; k++) {
      const r = (k + 1) / rings * H * 0.45 * (0.6 + e * 0.5) + pulse * 30;
      g.strokeStyle = `hsl(${(hue + k * 25) % 360} 90% ${50 + pulse * 30}% / ${1 - k / rings})`;
      g.lineWidth = 4 + pulse * 10;
      g.beginPath(); g.arc(W / 2, H / 2, r, 0, Math.PI * 2); g.stroke();
    }
    g.fillStyle = `hsl(${hue} 100% ${60 + pulse * 30}%)`;
    g.beginPath(); g.arc(W / 2, H / 2, 20 + pulse * 40 + e * 30, 0, Math.PI * 2); g.fill();
  } else {
    game.update(audio.currentTime);
    game.draw(g, W, H, t, ended);
  }
}
draw();
