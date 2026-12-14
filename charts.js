// Only user-authored timing travels with a chart. No playback history, audio,
// model results, playlist position or device calibration.
const prefix = 'beatsync:chart:1:';
const latencyKey = 'beatsync:delay:1';
const validId = id => typeof id === 'string' && /^[\w-]{11}$/.test(id);
// Saved charts may also belong to a Spotify track. Shared links are YouTube only.
const storedId = id => validId(id) || (typeof id === 'string' && /^[A-Za-z0-9]{22}$/.test(id));
export const MAX_SECTIONS = 64;
const maxSeconds = 12 * 3600;

export function validChart(chart) {
  if (!chart || !Number.isInteger(chart.offset) || Math.abs(chart.offset) > 600000) return false;
  const { segments } = chart;
  return Array.isArray(segments) && segments.length > 0 && segments.length <= MAX_SECTIONS &&
    segments.every((s, i) => s && Number.isFinite(s.start) && s.start < maxSeconds &&
      (i === 0 ? s.start === 0 : s.start > segments[i - 1].start) &&
      Number.isFinite(s.bpm) && s.bpm >= 30 && s.bpm <= 300 &&
      Number.isFinite(s.anchor) && Math.abs(s.anchor) <= maxSeconds + 2);
}

export function chartHash(id, chart) {
  if (!validId(id) || !validChart(chart)) throw new Error('Invalid chart');
  const rows = chart.segments.map(({ start, bpm, anchor }) => [start, bpm, anchor]);
  return '#chart=' + encodeURIComponent(JSON.stringify([1, id, chart.offset, rows]));
}

export function readHash(hash) {
  if (!hash.startsWith('#chart=') || hash.length > 10000) return null;
  try {
    const [version, id, offset, rows] = JSON.parse(decodeURIComponent(hash.slice(7)));
    if (version !== 1 || !validId(id) || !Array.isArray(rows) || rows.length > MAX_SECTIONS) return null;
    const segments = rows.map(([start, bpm, anchor]) => ({ start, bpm, anchor }));
    const chart = { offset, segments };
    return validChart(chart) ? { id, chart } : null;
  } catch { return null; }
}

// Storage can be unavailable, full, or contain an obsolete chart.
export function loadChart(id) {
  if (!storedId(id)) return null;
  try {
    const chart = JSON.parse(localStorage.getItem(prefix + id));
    return validChart(chart) ? chart : null;
  } catch { return null; }
}

export function storeChart(id, chart) {
  if (!storedId(id)) return false;
  try {
    if (chart === null) localStorage.removeItem(prefix + id);
    else if (validChart(chart)) localStorage.setItem(prefix + id, JSON.stringify(chart));
    else return false;
    return true;
  } catch { return false; }
}

export function loadDelay() {
  try {
    const ms = Number(localStorage.getItem(latencyKey));
    if (Number.isInteger(ms) && Math.abs(ms) <= 500) return ms;
  } catch {}
  return 0;
}

export function storeDelay(ms) {
  if (!Number.isInteger(ms) || Math.abs(ms) > 500) return false;
  try {
    localStorage.setItem(latencyKey, String(ms));
    return true;
  } catch { return false; }
}
