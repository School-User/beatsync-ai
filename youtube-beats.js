// Only accept individual videos and explicit playlist links. A watch URL often
// includes an unrelated radio mix, so keep the chosen video in that case.
export function parseLink(value) {
  let url;
  try { url = new URL(value.trim()); } catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
  const path = url.pathname.replace(/\/$/, '');
  let id;
  if (url.hostname === 'youtu.be') id = path.slice(1);
  else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(url.hostname)) {
    if (path === '/playlist') {
      const list = url.searchParams.get('list');
      return /^[\w-]{2,128}$/.test(list || '') ? { list } : null;
    }
    if (path === '/watch') id = url.searchParams.get('v');
    else id = path.match(/^\/(?:shorts|embed)\/([\w-]+)$/)?.[1];
  }
  return /^[\w-]{11}$/.test(id || '') ? { videoId: id } : null;
}

// Fit a straight line to the last taps in song time. The slope gives the
// beat period, and the intercept smooths small errors in individual taps.
export function tapTempo(taps) {
  const n = taps.length;
  if (n < 4) return null;
  const center = (n - 1) / 2;
  const mean = taps.reduce((a, b) => a + b, 0) / n;
  const slope = taps.reduce((a, t, i) => a + (i - center) * (t - mean), 0) * 12 / (n * (n * n - 1));
  const bpm = Math.round(60 / slope * 10) / 10;
  if (!(bpm >= 30 && bpm <= 300)) return null;
  return { bpm, anchor: mean + center * slope };
}

// A user-defined grid for recorded songs. No audio samples from the player.
export function beatGrid(bpm, anchor, duration) {
  if (!(bpm >= 30 && bpm <= 300 && duration > 0 && duration <= 12 * 3600)
      || !Number.isFinite(anchor)) throw new Error('Use a recorded video and a tempo from 30 to 300 BPM.');
  const step = 60 / bpm;
  const first = anchor - Math.floor(anchor / step) * step;
  const ticks = [];
  for (let i = 0; first + i * step < duration; i++) ticks.push(first + i * step);
  return { bpm, ticks, duration };
}

export function gridChart({ ticks }, level) {
  const pattern = [0, 2, 4, 3, 1, 3, 2, 1];
  const notes = [];
  for (const [i, t] of ticks.entries()) {
    if (level === 'easy' && i % 2) continue;
    notes.push({ t, lane: pattern[notes.length % pattern.length] });
    if (level === 'hard' && i % 2 && i + 1 < ticks.length) {
      notes.push({ t: (t + ticks[i + 1]) / 2, lane: pattern[notes.length % pattern.length] });
    }
  }
  return notes;
}
