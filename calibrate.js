// Optional delay test: tap along to clicks and measure how late the taps arrive.
// Space clicks farther apart than the full ±500 ms measurement window.
// At a one-second interval a late tap could also be the next early tap.
export const CLICK_GAP = 1.2;
const WARMUP = 2, CLICKS = 12, LIMIT = 500;
const MIN_TAPS = 6, MAX_SPREAD = 60;   // Reject sparse taps and high variation between clicks.

const median = a => {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// taps and first (the first click) are in seconds. Returns null until enough clicks have a tap.
// Positive ms means late taps; spread is the typical distance from the median.
export function tapDelay(taps, first) {
  const byClick = new Map();
  for (const t of taps) {
    const i = Math.round((t - first) / CLICK_GAP);
    if (i >= WARMUP && i < CLICKS && !byClick.has(i)) byClick.set(i, (t - first - i * CLICK_GAP) * 1000);
  }
  const delays = [...byClick.values()];
  if (delays.length < MIN_TAPS) return null;
  const mid = median(delays);
  return {
    ms: Math.max(-LIMIT, Math.min(LIMIT, Math.round(mid))) + 0,   // + 0 turns -0 into 0
    spread: median(delays.map(d => Math.abs(d - mid))),
  };
}

export function bindCalibration(button, onApply, pause) {
  const dialog = document.createElement('dialog');
  dialog.className = 'card';
  dialog.style.cssText = 'color: inherit; max-width: 26em';
  dialog.setAttribute('aria-label', 'Measure delay');
  dialog.innerHTML = `
    <p><strong>Measure delay</strong></p>
    <p>Use the speakers or headphones you play with. You will hear ${CLICKS} quiet clicks, one every ${CLICK_GAP} seconds.
      Tap along with the sound using touch, the mouse, Space or Enter.</p>
    <button type="button" data-tap hidden style="width: 100%; padding: 28px; touch-action: manipulation">Tap</button>
    <p role="status"></p>
    <div class="row">
      <button type="button" data-start>Start clicks</button>
      <button type="button" data-apply hidden>Apply</button>
      <button type="button" data-cancel>Cancel</button>
    </div>`;
  document.body.append(dialog);
  const [tap, start, apply, cancel] = ['tap', 'start', 'apply', 'cancel'].map(n => dialog.querySelector(`[data-${n}]`));
  const status = dialog.querySelector('[role=status]');
  let ctx, timer, first, taps, result;

  function stop() {                       // closing the context also drops clicks not yet played
    clearTimeout(timer);
    ctx?.close();
    ctx = null;
    tap.hidden = true;
    start.hidden = false;
  }
  function reset() {
    stop();
    result = null;
    apply.hidden = true;
    start.textContent = 'Start clicks';
    status.textContent = '';
  }
  function finish() {
    stop();
    start.textContent = 'Try again';
    const measured = tapDelay(taps, first);
    if (!measured) status.textContent = 'Not enough taps. Tap once for each click.';
    else if (measured.spread > MAX_SPREAD) status.textContent = 'Those taps were uneven. Try again with the sound.';
    else {
      result = measured.ms;
      status.textContent = `Measured delay: ${result} ms.`;
      apply.hidden = false;
    }
    (apply.hidden ? start : apply).focus();
  }

  async function run() {
    reset();
    pause();
    taps = [];
    first = Infinity;
    let audio;
    try {
      audio = ctx = new AudioContext();
      start.hidden = true;
      tap.hidden = false;
      tap.focus();
      await audio.resume();
      if (ctx !== audio) return;          // cancelled while audio was starting
      first = audio.currentTime + 1;
      for (let i = 0; i < CLICKS; i++) {
        const t = first + i * CLICK_GAP, osc = audio.createOscillator(), gain = audio.createGain();
        osc.frequency.value = 1000;
        gain.gain.setValueAtTime(0.12, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
        osc.connect(gain).connect(audio.destination);
        osc.start(t);
        osc.stop(t + 0.05);
        if (i === CLICKS - 1) osc.onended = () => { if (ctx === audio) timer = setTimeout(finish, LIMIT); };
      }
      status.textContent = 'Tap with each click.';
    } catch {
      if (audio && ctx !== audio) return;
      reset();
      status.textContent = 'This browser could not play the clicks. Enter the delay by hand instead.';
    }
  }

  // Press events, because click fires on release. Handler time matches how the game judges a tap.
  const record = e => { e.preventDefault(); if (ctx) taps.push(ctx.currentTime); };
  tap.addEventListener('pointerdown', e => { if (e.button === 0) record(e); });
  tap.addEventListener('keydown', e => {
    if (e.code !== 'Space' && e.key !== 'Enter') return;
    if (e.repeat) e.preventDefault(); else record(e);
  });
  start.addEventListener('click', run);
  cancel.addEventListener('click', () => dialog.close());
  apply.addEventListener('click', () => { const ms = result; dialog.close(); onApply(ms); });
  // Also covers Escape. The event arrives late, so ignore it if the dialog is already open again.
  dialog.addEventListener('close', () => { if (!dialog.open) reset(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && ctx) reset(); });
  button.addEventListener('click', () => { reset(); dialog.showModal(); });
}
