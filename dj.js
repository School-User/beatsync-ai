// Two-deck DJ controller. Each deck: <audio> -> EQ (low/mid/high) -> volume -> crossfader -> speakers.
import { analyze } from './analyze.js';
import { lastTick, beatPhase, syncRate, phaseShift } from './beats.js';

const RANGE = 0.16;                  // tempo slider +-16%
const ctx = new AudioContext();      // starts suspended; resumed on the first Play click
const decks = ['A', 'B'].map(makeDeck);
const other = d => decks[1 - decks.indexOf(d)];

function makeDeck(name) {
  const root = document.createElement('section');
  root.className = 'card deck';
  root.innerHTML = `
    <h2><span>Deck ${name}</span><span class="beat"></span></h2>
    <input type="file" accept="audio/*" aria-label="Song for deck ${name}">
    <div><span class="bpm">-</span> BPM <span class="note orig"></span></div>
    <div class="dstatus" role="status"></div>
    <canvas width="500" height="110"></canvas>
    <div class="row">
      <button data-a="play" disabled>Play</button>
      <button data-a="cue" disabled title="Back to the first beat">Cue</button>
      <button data-a="sync" disabled>SYNC</button>
      <button data-a="back" disabled title="Nudge back">◀</button>
      <button data-a="fwd" disabled title="Nudge forward">▶</button>
    </div>
    <div class="tempo"><span>Tempo</span><input type="range" class="rate" min="${-RANGE * 100}" max="${RANGE * 100}" step="0.1" value="0"><span class="ratev">0.0%</span></div>
    <div class="knobs">
      <label>Low<input type="range" class="eq" data-b="low" min="-26" max="6" value="0"></label>
      <label>Mid<input type="range" class="eq" data-b="mid" min="-26" max="6" value="0"></label>
      <label>High<input type="range" class="eq" data-b="high" min="-26" max="6" value="0"></label>
      <label>Volume<input type="range" class="vol" min="0" max="1" step="0.01" value="0.9"></label>
    </div>`;
  document.getElementById('decks').append(root);

  const el = new Audio();
  el.preservesPitch = true;          // "key lock": tempo changes don't change pitch
  // createMediaElementSource may only be called once per element, so the chain is built here, once.
  const eq = {
    low: new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 250 }),
    mid: new BiquadFilterNode(ctx, { type: 'peaking', frequency: 1000, Q: 0.8 }),
    high: new BiquadFilterNode(ctx, { type: 'highshelf', frequency: 4000 }),
  };
  const vol = new GainNode(ctx, { gain: 0.9 }), xf = new GainNode(ctx);
  ctx.createMediaElementSource(el).connect(eq.low).connect(eq.mid).connect(eq.high).connect(vol).connect(xf).connect(ctx.destination);

  const q = s => root.querySelector(s);
  const d = { name, root, el, xf, A: null, url: null, status: s => (q('.dstatus').textContent = s) };
  const buttons = root.querySelectorAll('button');

  q('input[type=file]').addEventListener('change', async e => {
    const f = e.target.files[0];
    if (!f) return;
    el.pause();
    buttons.forEach(b => (b.disabled = true));
    try {
      const buf = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await f.arrayBuffer());
      d.A = await analyze(buf, d.status, { mood: false });
    } catch (err) {
      d.A = null;
      return d.status(`Could not load that file: ${err.message || err}`);
    }
    if (d.url) URL.revokeObjectURL(d.url);
    el.src = d.url = URL.createObjectURL(f);
    el.currentTime = d.A.ticks[0] || 0;
    buttons.forEach(b => (b.disabled = false));
    q('.orig').textContent = `(song: ${d.A.bpm.toFixed(1)})`;
    d.status('');
    showRate();
  });

  function setRate(r) {
    el.playbackRate = r;
    q('.rate').value = ((r - 1) * 100).toFixed(1);
    showRate();
  }
  function showRate() {
    q('.ratev').textContent = `${((el.playbackRate - 1) * 100).toFixed(1)}%`;
    if (d.A) q('.bpm').textContent = (d.A.bpm * el.playbackRate).toFixed(1);
  }
  d.setRate = setRate;

  q('.rate').addEventListener('input', e => setRate(1 + e.target.value / 100));
  q('.rate').addEventListener('dblclick', () => setRate(1));
  q('.vol').addEventListener('input', e => (vol.gain.value = +e.target.value));
  root.querySelectorAll('.eq').forEach(k => k.addEventListener('input', () => (eq[k.dataset.b].gain.value = +k.value)));

  const act = {
    async play() {
      await ctx.resume();
      if (el.paused) await el.play(); else el.pause();
    },
    cue() { el.pause(); el.currentTime = d.A.ticks[0] || 0; },
    sync() {
      const o = other(d);
      if (!o.A) return d.status(`Load a song on deck ${o.name} first.`);
      const r = syncRate(o.A.bpm, o.el.playbackRate, d.A.bpm, RANGE);
      if (r === null) return d.status(`Tempos too far apart to sync (more than ${RANGE * 100}%).`);
      setRate(r);
      // Line up the beats too: works whether this deck is playing or paused and waiting.
      el.currentTime = Math.max(0, el.currentTime + phaseShift(o.A.ticks, o.el.currentTime, d.A.ticks, el.currentTime));
      d.status(o.el.paused ? `Tempo matched to deck ${o.name}. Play both to line up beats.` : `Synced to deck ${o.name}.`);
    },
    back() { el.currentTime = Math.max(0, el.currentTime - 0.02); },
    fwd() { el.currentTime += 0.02; },
  };
  buttons.forEach(b => b.addEventListener('click', () => act[b.dataset.a]()));
  el.addEventListener('play', () => (q('[data-a=play]').textContent = 'Pause'));
  el.addEventListener('pause', () => (q('[data-a=play]').textContent = 'Play'));

  d.draw = () => drawDeck(d, q('canvas'), q('.beat'));
  return d;
}

// Equal-power crossfader: no volume dip in the middle.
const xfInput = document.getElementById('xf');
function setXf() {
  const x = +xfInput.value;
  decks[0].xf.gain.value = Math.cos(x * Math.PI / 2);
  decks[1].xf.gain.value = Math.sin(x * Math.PI / 2);
}
xfInput.addEventListener('input', setXf);
xfInput.addEventListener('dblclick', () => { xfInput.value = 0.5; setXf(); });
setXf();

// Scrolling waveform (loudness) with beat markers; playhead in the middle.
const HUES = { A: 190, B: 320 };
function drawDeck(d, cv, dot) {
  const g = cv.getContext('2d'), W = cv.width, H = cv.height;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  if (!d.A) return;
  const t = d.el.currentTime, pps = 80;                       // pixels per second of song
  const { energy, energyRate, ticks } = d.A;
  g.fillStyle = `hsl(${HUES[d.name]} 80% 55%)`;
  for (let x = 0; x < W; x++) {
    const e = energy[Math.floor((t + (x - W / 2) / pps) * energyRate)] || 0;
    g.fillRect(x, H / 2 - e * H * 0.45, 1, e * H * 0.9);
  }
  const from = Math.max(0, lastTick(ticks, t - W / 2 / pps));
  for (let i = from; i < ticks.length && ticks[i] < t + W / 2 / pps; i++) {
    const x = W / 2 + (ticks[i] - t) * pps;
    g.fillStyle = i % 4 === 0 ? '#fffc' : '#fff5';            // every 4th beat brighter (approx. bar lines)
    g.fillRect(x, 0, i % 4 === 0 ? 2 : 1, H);
  }
  g.fillStyle = '#f33'; g.fillRect(W / 2 - 1, 0, 2, H);
  const p = beatPhase(ticks, t);
  dot.style.background = !d.el.paused && p !== null && p < 0.2 ? `hsl(${HUES[d.name]} 90% 60%)` : '#333';
}

(function loop() { requestAnimationFrame(loop); decks.forEach(d => d.draw()); })();
