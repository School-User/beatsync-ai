// Two-deck DJ controller. Each deck: <audio> -> EQ (low/mid/high) -> volume -> crossfader -> speakers.
import { bindTrack } from './track.js';
import { lastTick, beatPhase, syncRate, beatFold, phaseShift, driftRate } from './beats.js';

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
      <button data-a="sync" aria-pressed="false" disabled>SYNC</button>
      <button data-a="back" disabled title="Nudge back" aria-label="Nudge back">◀</button>
      <button data-a="fwd" disabled title="Nudge forward" aria-label="Nudge forward">▶</button>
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
  const d = { name, root, el, xf, A: null, rate: 1, synced: false, status: s => (q('.dstatus').textContent = s) };
  const buttons = root.querySelectorAll('button');

  d.load = bindTrack(q('input[type=file]'), el, {
    status: d.status,
    reset() {
      el.loop = false;
      d.unsync();
      if (other(d).synced) other(d).unsync('SYNC off: the other deck changed songs.');
      d.A = null;
      buttons.forEach(b => (b.disabled = true));
      q('.orig').textContent = '';
      q('.bpm').textContent = '-';
      q('.beat').style.background = '#333';
      setRate(1);
    },
    ready(beats) {
      d.A = beats;
      el.currentTime = beats.ticks[0] || 0;
      buttons.forEach(b => (b.disabled = false));
      q('.orig').textContent = `(song: ${beats.bpm.toFixed(1)})`;
      showRate();
    },
  });

  // d.rate is the tempo the user sees. SYNC may run the audio very slightly off it.
  function setRate(r) {
    d.rate = el.playbackRate = r;
    q('.rate').value = ((r - 1) * 100).toFixed(1);
    showRate();
  }
  function showRate() {
    q('.ratev').textContent = `${((d.rate - 1) * 100).toFixed(1)}%`;
    if (d.A) q('.bpm').textContent = (d.A.bpm * d.rate).toFixed(1);
  }
  function setSynced(on) {
    d.synced = on;
    d.error = d.bias = 0;              // smoothed beat error, and the user's nudges on top of it
    q('[data-a=sync]').setAttribute('aria-pressed', on);
  }
  d.unsync = (message = '') => {
    if (!d.synced) return;
    setSynced(false);
    setRate(d.rate);
    d.status(message);
  };
  // Remove the manual nudge before wrapping the phase. Adding a large
  // bias afterwards can leave a permanent one-beat error.
  const beatError = o => phaseShift(o.A.ticks, o.el.currentTime, d.A.ticks, el.currentTime - d.bias,
    beatFold(o.A.bpm, o.rate, d.A.bpm, d.rate));
  d.resetDrift = () => {
    d.error = 0;
    if (el.playbackRate !== d.rate) el.playbackRate = d.rate;
  };
  // Jump straight onto the beat. Small errors left after that are closed by follow().
  d.align = () => {
    el.currentTime = Math.max(0, el.currentTime + beatError(other(d)));
    d.resetDrift();
  };
  d.follow = () => {
    const o = other(d);
    if (!d.synced) return;
    const r = syncRate(o.A.bpm, o.rate, d.A.bpm, RANGE);
    if (r === null) return d.unsync(`SYNC off: tempos are more than ${RANGE * 100}% apart.`);
    if (Math.abs(r - d.rate) > 1e-6) setRate(r);
    if (el.paused || o.el.paused || el.seeking || o.el.seeking) return d.resetDrift();
    d.error += (beatError(o) - d.error) * 0.3;     // single beat markers are a little uneven
    el.playbackRate = d.rate * driftRate(d.error);
  };

  q('.rate').addEventListener('input', e => { d.unsync('SYNC off: tempo changed by hand.'); setRate(1 + e.target.value / 100); });
  q('.rate').addEventListener('dblclick', () => { d.unsync(); setRate(1); });
  q('.vol').addEventListener('input', e => (vol.gain.value = +e.target.value));
  root.querySelectorAll('.eq').forEach(k => k.addEventListener('input', () => (eq[k.dataset.b].gain.value = +k.value)));

  function nudge(s) {
    if (d.synced) d.bias += s;         // keep the correction, or SYNC would undo it
    el.currentTime = Math.max(0, el.currentTime + s);
  }
  const act = {
    async play() {
      await ctx.resume();
      if (document.querySelector("main").hidden) return;
      if (el.paused) await el.play(); else el.pause();
    },
    cue() { el.pause(); el.currentTime = d.A.ticks[0] || 0; },
    sync() {
      const o = other(d);
      if (d.synced) return d.unsync('SYNC off.');
      if (!o.A) return d.status(`Load a song on deck ${o.name} first.`);
      const r = syncRate(o.A.bpm, o.rate, d.A.bpm, RANGE);
      if (r === null) return d.status(`Tempos too far apart to sync (more than ${RANGE * 100}%).`);
      o.unsync();                        // two decks chasing each other would never settle
      setRate(r);
      setSynced(true);
      d.align();
      d.status(`Following deck ${o.name}.`);
    },
    back() { nudge(-0.02); },
    fwd() { nudge(0.02); },
  };
  buttons.forEach(b => b.addEventListener('click', () => act[b.dataset.a]()));
  el.addEventListener('play', () => (q('[data-a=play]').textContent = 'Pause'));
  el.addEventListener('pause', () => {
    q('[data-a=play]').textContent = 'Play';
    // A paused leader must not leave the follower at a corrective speed.
    const follower = d.synced ? d : other(d);
    if (follower.synced) follower.resetDrift();
  });
  // Starting either deck, or seeking the leading one, needs a fresh jump onto the beat.
  // Not 'playing': that also fires after every seek, so each jump would cause another.
  el.addEventListener('play', () => { for (const x of [d, other(d)]) if (x.synced && !x.el.paused && !other(x).el.paused) x.align(); });
  el.addEventListener('seeked', () => { const o = other(d); if (o.synced && !o.el.paused) o.align(); });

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

setInterval(() => decks.forEach(d => d.follow()), 250);
(function loop() { requestAnimationFrame(loop); decks.forEach(d => d.draw()); })();

// The private launcher supplies Spotify controls on their own origin. No Spotify
// credentials or audio enter the mixer. Choosing a song there for a deck sends back
// its title and the id of the user's own copy, which the launcher serves from Music.
if (location.origin === 'http://127.0.0.1:18763') {
  const origin = 'http://127.0.0.1:18764';
  const link = document.querySelector('nav a[href="' + origin + '/"]');
  if (link) {
    const main = document.querySelector('main');
    const intro = document.querySelector('.sub');
    const panel = document.createElement('section');
    panel.hidden = true;
    panel.className = 'card';
    panel.innerHTML = `
      <h2>Spotify playback</h2>
      <p>Both decks are paused. Your songs and mixer settings are still here.</p>
      <p>Use the Spotify window to pick a song. For your speaker, choose this laptop in Spotify’s device menu.</p>
      <div class="row"><button id="focusRemote">Show Spotify controls</button>
        <button id="backToDecks">Return to decks</button></div>
      <p class="note">Pause Spotify before playing a deck. Returning here won’t start either deck.</p>`;
    document.querySelector('header').append(panel);
    const select = document.createElement('button');
    select.textContent = 'Use Spotify';
    select.style.cssText = 'background:#f0c;color:#100815;cursor:pointer;font-weight:700';
    const picker = document.createElement('div');
    picker.className = 'row';
    const demo = document.createElement('button');
    demo.textContent = 'Preparing loops…';
    demo.disabled = true;
    const guide = document.createElement('span');
    guide.className = 'note';
    guide.textContent = 'Play Spotify requests or try two original loops at 120 and 128 BPM.';
    const pair = [];
    const synth = new Worker(new URL('./demo-track.js', import.meta.url), {type: 'module'});
    synth.onmessage = ({data}) => {
      pair.push(data);
      if (pair.length < 2) return;
      synth.terminate();
      demo.disabled = false;
      demo.textContent = 'Load demo decks';
    };
    synth.onerror = () => {
      synth.terminate();
      demo.textContent = 'Loops unavailable';
    };
    for (const deck of decks) synth.postMessage(deck.name);
    const playBoth = document.createElement('button');
    playBoth.hidden = true;
    playBoth.textContent = 'Play both';
    function updatePair() {
      playBoth.hidden = !decks.every(d => d.el.loop);
      playBoth.textContent = decks.some(d => !d.el.paused) ? 'Pause both' : 'Play both';
    }
    for (const deck of decks) {
      deck.el.addEventListener('play', updatePair);
      deck.el.addEventListener('pause', updatePair);
      deck.root.querySelector('input[type=file]').addEventListener('change', () => {
        updatePair();
        if (playBoth.hidden) guide.textContent = 'Load a song on each deck to mix your files.';
      });
    }
    demo.onclick = () => {
      if (decks.some(d => d.root.querySelector('input[type=file]').files.length || d.root.querySelector('.dtitle').textContent) &&
          !confirm('Replace your loaded songs with the demo loops?')) return;
      decks.forEach((deck, i) => {
        const {file, score} = pair[i];
        deck.root.querySelector('input[type=file]').value = '';
        deck.title('');
        deck.load(file, {preset: score});
        deck.el.loop = true;
        deck.root.querySelector('.orig').textContent = file.name.slice(0, -4) + ' · ' + score.bpm + ' BPM';
        for (const knob of deck.root.querySelectorAll('.knobs input')) {
          knob.value = knob.defaultValue;
          knob.dispatchEvent(new Event('input'));
        }
      });
      xfInput.value = 0.25;
      setXf();
      updatePair();
      guide.textContent = 'Play both, press SYNC on B, then slide the crossfader from A to B. Try turning down Low on B.';
    };
    playBoth.onclick = async () => {
      if (decks.some(d => !d.el.paused)) {
        decks.forEach(d => d.el.pause());
        return;
      }
      try {
        await ctx.resume();
        if (!main.hidden && !playBoth.hidden) await Promise.all(decks.map(d => d.el.play()));
      } catch {
        decks.forEach(d => d.el.pause());
        guide.textContent = 'Playback interrupted. Try Play both again.';
      }
    };
    // ---- choose a deck's song from Spotify ----
    const chooser = document.createElement('dialog');
    chooser.className = 'chooser';
    chooser.innerHTML = `<div class="row" style="justify-content:space-between;margin:0 0 8px"><strong></strong><button>Close</button></div>
      <iframe title="Spotify songs"></iframe>`;
    document.body.append(chooser);
    const frame = chooser.querySelector('iframe');
    chooser.querySelector('button').onclick = () => chooser.close();
    for (const deck of decks) {
      const choose = document.createElement('button');
      choose.textContent = 'Choose from Spotify';
      choose.setAttribute('aria-label', `Choose a song from Spotify for deck ${deck.name}`);
      const name = document.createElement('div');
      name.className = 'dtitle';
      const input = deck.root.querySelector('input[type=file]');
      input.after(choose, name);
      input.addEventListener('change', () => { if (input.files[0]) deck.title(''); });
      deck.title = text => { deck.request = null; name.textContent = text; };
      choose.onclick = () => {
        chooser.querySelector('strong').textContent = `Song for deck ${deck.name}`;
        const src = `${origin}/#deck-${deck.name}`;
        if (frame.src !== src) frame.src = src;        // only the #part changes, so the list stays open
        chooser.showModal();
      };
      deck.el.addEventListener('play', () => { if (frame.src) frame.contentWindow.postMessage('pause-spotify', origin); });
    }
    async function loadCopy(deck, id, title) {
      chooser.close();
      const request = deck.request = {};
      deck.status('Opening your copy...');
      try {
        const res = await fetch('library/' + encodeURIComponent(id));
        if (!res.ok) throw new Error();
        const file = new File([await res.blob()], title);
        if (deck.request !== request) return;          // another song was chosen meanwhile
        deck.root.querySelector('input[type=file]').value = '';
        deck.title(title);
        deck.load(file);
        updatePair();
        if (playBoth.hidden) guide.textContent = 'Load a song on each deck, then press SYNC on one of them.';
      } catch {
        if (deck.request === request) deck.status('Could not open that song. Choose it again.');
      }
    }
    window.addEventListener('message', ({ origin: from, source, data }) => {
      if (from !== origin || source !== frame.contentWindow) return;
      if (data === 'pause-decks') return decks.forEach(d => d.el.pause());
      const deck = decks.find(d => d.name === data?.deck);
      if (deck && typeof data.load === 'string' && typeof data.title === 'string') loadCopy(deck, data.load, data.title);
    });
    picker.append(select, demo, playBoth, guide);
    main.prepend(picker);
    let remote;
    function restore() {
      main.hidden = intro.hidden = false;
      panel.hidden = true;
      select.focus();
    }
    function openRemote() {
      if (!remote || remote.closed) {
        remote = window.open(origin + '/#dj', '_blank', 'popup,width=1060,height=850');
      }
      if (!remote) {
        select.textContent = 'Allow pop-ups and try Spotify again';
        return;
      }
      for (const deck of decks) deck.el.pause();
      main.hidden = intro.hidden = true;
      panel.hidden = false;
      remote.focus();
    }
    link.onclick = event => { event.preventDefault(); openRemote(); };
    select.onclick = openRemote;
    panel.querySelector('#focusRemote').onclick = openRemote;
    panel.querySelector('#backToDecks').onclick = restore;
    window.addEventListener('message', event => {
      if (event.origin === origin && event.source === remote && event.data === 'return-to-decks') restore();
    });
  }
}
