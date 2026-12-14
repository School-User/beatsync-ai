import { lastTick } from './beats.js';
import { Game, makeChart, KEYS, KEY_LABELS, COLORS } from './game.js';

const $ = id => document.getElementById(id);
// Both players supply a clock in seconds. The streaming page can substitute
// a practice chart when the user sets the tempo by hand.
export function createStage(clock, replay) {
  const cv = $('cv'), g = cv.getContext('2d');
  let A = null, game = null, mode = 'show', chart = makeChart;
  let look = { right: 0, up: 0 };          // radians, from head tracking

  const pads = document.createElement('div');
  pads.className = 'lane-pads';
  pads.hidden = true;
  const summary = document.createElement('section');
  summary.className = 'round card';
  summary.hidden = true;
  summary.setAttribute('aria-label', 'Round results');
  cv.after(pads, summary);

  function clearRound() {
    cv.classList.remove('complete');
    summary.hidden = true;
    pads.hidden = mode !== 'game' || !A;
  }

  function setTrack(track, build = makeChart) {
    A = track;
    chart = build;
    $('modes').hidden = cv.hidden = !track;
    if (track) resetGame();
    else { game = null; clearRound(); }
  }

  for (const m of ['show', 'game']) $(m).addEventListener('click', () => {
    if (mode === m) return;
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
    clearRound();
    if (mode !== 'game') {
      game = null;
      $('hint').textContent = '';
      return;
    }
    const start = clock.startTime ?? 0, end = clock.endTime ?? Infinity;
    const notes = chart(A, $('level').value);
    // An offset can put beats outside the recording. They were never
    // playable, so exclude them from the score and the best-score key.
    game = new Game(notes.filter(n => n.t >= start && n.t < end));
    if (clock.currentTime - start > 0.5) game.skipTo(clock.currentTime);

    $('hint').textContent = `${game.notes.length - game.skipped} notes · Press ${KEY_LABELS.join(' ')} or tap the pads when notes reach the circles.`;
  }

  function finish(t) {
    game.finish(t);
    pads.hidden = true;
    cv.classList.add('complete');
    summary.hidden = false;
    const { perfect, good, miss } = game.counts;
    const total = perfect + good + miss;
    const accuracy = (game.accuracy * 100).toFixed(1);
    const grade = total ? game.grade : '–';
    let note = 'No notes left at this position.';
    if (total && game.skipped) note = `Practice run · ${game.skipped} skipped`;
    if (total && !game.skipped) {
      note = 'Round complete';
      // Store a score under the note pattern, never the file name or audio.
      let hash = 2166136261;
      for (const n of game.notes) hash = Math.imul(hash ^ (Math.round(n.t * 1000) * 5 + n.lane), 16777619);
      const key = `beatsync:best:${$('level').value}:${hash >>> 0}`;
      try {
        const best = Number(localStorage.getItem(key)) || 0;
        if (game.score > best) {
          localStorage.setItem(key, String(game.score));
          note = 'New personal best';
        } else if (best) note = `Personal best · ${best.toLocaleString()}`;
      } catch { /* Still show results when storage is unavailable. */ }
    }
    $('hint').textContent = note;
    summary.innerHTML = `
      <div role="status">
        <div class="grade">${grade}</div>
        <strong>${game.score.toLocaleString()} points</strong>
        <p>${accuracy}% accuracy · ${game.maxCombo} best combo</p>
        <div class="judgments"><span>${perfect} perfect</span><span>${good} good</span><span>${miss} missed</span></div>
      </div>`;
    if (replay) {
      const button = document.createElement('button');
      button.textContent = 'Play again';
      button.onclick = async () => {
        try { await replay(); }
        catch { $('hint').textContent = 'Use the player to restart playback.'; }
      };
      summary.append(button);
    }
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
  const playing = () => game && !game.finished && !clock.paused && !clock.ended && !clock.seeking;
  function hit(lane) {
    if (!playing()) return;
    game.press(lane, clock.currentTime);
    const pad = pads.children[lane];
    pad.classList.add('lit');
    clearTimeout(pad.timer);
    pad.timer = setTimeout(() => pad.classList.remove('lit'), 120);
  }
  KEY_LABELS.forEach((key, lane) => {
    const pad = document.createElement('button');
    pad.type = 'button';
    pad.style.setProperty('--hue', COLORS[lane]);
    pad.textContent = key;
    pad.setAttribute('aria-label', `Lane ${lane + 1}, ${key}`);
    pad.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      hit(lane);
    });
    pad.addEventListener('click', e => { if (!e.detail) hit(lane); });
    pads.append(pad);
  });
  addEventListener('keydown', e => {
    const lane = KEYS.indexOf(e.code) >= 0 ? KEYS.indexOf(e.code) : ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].indexOf(e.code);
    if (lane < 0 || e.repeat || e.ctrlKey || e.altKey || e.metaKey || !playing()) return;
    if (e.target.isContentEditable || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    e.preventDefault();
    hit(lane);
  });
  cv.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !playing()) return;
    const r = cv.getBoundingClientRect();
    hit(game.laneAt((e.clientX - r.left) * cv.width / r.width, cv.width));
  });

  // ---- drawing ----
  function draw() {
    requestAnimationFrame(draw);
    if (!A || cv.hidden) return;
    const W = cv.width, H = cv.height, t = clock.currentTime;
    if (game && clock.ended) {
      if (!game.finished) finish(t);
      return;
    }
    if (game?.finished && !clock.paused) resetGame();
    const i = lastTickBefore(t);
    const since = i >= 0 ? t - A.ticks[i] : 9;
    const pulse = clock.paused ? 0 : Math.exp(-since * 8);
    const hue = moodHue(), e = energyAt(t);

    g.fillStyle = `hsl(${hue} 60% ${4 + pulse * 10}%)`;
    g.fillRect(0, 0, W, H);

    if (mode === 'show') {
      const rings = 6;
      const cx = W / 2 + Math.max(-1, Math.min(1, look.right)) * W * 0.4;
      const cy = H / 2 - Math.max(-1, Math.min(1, look.up)) * H * 0.4;
      for (let k = 0; k < rings; k++) {
        const r = (k + 1) / rings * H * 0.45 * (0.6 + e * 0.5) + pulse * 30;
        g.strokeStyle = `hsl(${(hue + k * 25) % 360} 90% ${50 + pulse * 30}% / ${1 - k / rings})`;
        g.lineWidth = 4 + pulse * 10;
        g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
      }
      g.fillStyle = `hsl(${hue} 100% ${60 + pulse * 30}%)`;
      g.beginPath(); g.arc(cx, cy, 20 + pulse * 40 + e * 30, 0, Math.PI * 2); g.fill();
    } else {
      if (playing()) game.update(t);
      game.draw(g, W, H, t);
    }
  }
  draw();
  return { setTrack, resetGame, look: direction => { look = direction; } };
}
