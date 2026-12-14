import { lastTick } from './beats.js';
import { Game, makeChart, KEYS, KEY_LABELS } from './game.js';

const $ = id => document.getElementById(id);
// Both players supply a clock in seconds. The streaming page can substitute
// a practice chart when the user sets the tempo by hand.
export function createStage(clock) {
  const cv = $('cv'), g = cv.getContext('2d');
  let A = null, game = null, mode = 'show', chart = makeChart;

  function setTrack(track, build = makeChart) {
    A = track;
    chart = build;
    $('modes').hidden = cv.hidden = !track;
    if (track) resetGame();
    else game = null;
  }

  for (const m of ['show', 'game']) $(m).addEventListener('click', () => {
    mode = m;
    $('show').setAttribute('aria-pressed', m === 'show');
    $('game').setAttribute('aria-pressed', m === 'game');
    $('level').hidden = m !== 'game';
    cv.height = m === 'game' ? 560 : 420;
    resetGame();
  });
  $('level').addEventListener('change', resetGame);
  function resetGame() {
    if (!A) return;
    game = new Game(chart(A, $('level').value));
    if (clock.currentTime > 0.5) game.skipTo(clock.currentTime);

    $('hint').textContent = mode === 'game'
      ? `${game.notes.length} notes. Hit ${KEY_LABELS.join(' ')} (or tap the lanes) as notes reach the circles.` : '';
  }

  // ---- helpers ----
  const lastTickBefore = t => lastTick(A.ticks, t);
  function moodHue() {                    // average the mood colors on the color wheel
    if (!A.moods) return 300;
    const hues = { happy: 50, sad: 220, relaxed: 140, aggressive: 0, danceable: 300 };
    let x = 0, y = 0;
    for (const [k, h] of Object.entries(hues)) {
      const w = A.moods[k] ** 2;
      x += w * Math.cos(h * Math.PI / 180); y += w * Math.sin(h * Math.PI / 180);
    }
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  const energyAt = t => A.energy?.[Math.min(A.energy.length - 1, Math.floor(t * A.energyRate))] || 0;

  // ---- game input ----
  const playing = () => mode === 'game' && game && !clock.paused;
  addEventListener('keydown', e => {
    const lane = KEYS.indexOf(e.code) >= 0 ? KEYS.indexOf(e.code) : ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].indexOf(e.code);
    if (lane < 0 || e.repeat || e.target.tagName === 'INPUT' || !playing()) return;
    e.preventDefault();
    game.press(lane, clock.currentTime);
  });
  cv.addEventListener('pointerdown', e => {
    if (!playing()) return;
    const r = cv.getBoundingClientRect();
    game.press(game.laneAt((e.clientX - r.left) * cv.width / r.width, cv.width), clock.currentTime);
  });

  // ---- drawing ----
  function draw() {
    requestAnimationFrame(draw);
    if (!A || cv.hidden) return;
    const W = cv.width, H = cv.height, t = clock.currentTime;
    const i = lastTickBefore(t);
    const since = i >= 0 ? t - A.ticks[i] : 9;
    const pulse = clock.paused ? 0 : Math.exp(-since * 8);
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
      if (!clock.paused || clock.ended) game.update(t);
      game.draw(g, W, H, t, clock.ended);
    }
  }
  draw();
  return { setTrack, resetGame };
}
