// 5-lane note-highway rhythm game. makeChart() is pure (tested in test/chart.test.mjs).
export const LANES = 5;
export const KEYS = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG'];
export const KEY_LABELS = ['A', 'S', 'D', 'F', 'G'];
export const COLORS = [190, 320, 95, 40, 265];   // hues: cyan, magenta, lime, amber, violet
const PERFECT = 0.045, GOOD = 0.1;         // hit windows in seconds, either side
const EPS = 1e-8;                         // keep exact hit boundaries inclusive
const LOOKAHEAD = 1.6;                     // seconds of notes visible on the highway

const avg = (arr, rate, t, len) => {
  const a = Math.floor(t * rate), b = Math.max(a + 1, Math.floor((t + len) * rate));
  let s = 0, c = 0;
  for (let i = a; i < b && i < arr.length; i++) { s += arr[i]; c++; }
  return c ? s / c : 0;
};

// Turn the beat tracker's ticks into notes. Lane = how bright the sound is right at the note,
// ranked across the song so all 5 lanes get used: low lanes = kicks/bass, high lanes = hats/vocals.
export function makeChart({ ticks, energy, bright, energyRate }, level = 'normal') {
  let times = level === 'easy' ? ticks.filter((_, i) => i % 2 === 0) : ticks.slice();
  if (level === 'hard') {
    // add off-beat notes wherever the half-beat between two beats is loud
    const mids = ticks.slice(1).map((t, i) => (t + ticks[i]) / 2);
    const loud = mids.map(m => avg(energy, energyRate, m, 0.05));
    const cut = loud.slice().sort((a, b) => a - b)[Math.floor(loud.length * 0.5)] ?? 1;
    times = times.concat(mids.filter((_, i) => loud[i] > cut)).sort((a, b) => a - b);
  }
  const b = times.map(t => avg(bright, energyRate, t, 0.1));
  const order = b.map((v, i) => i).sort((x, y) => b[x] - b[y]);
  const lane = new Array(times.length);
  order.forEach((idx, rank) => { lane[idx] = Math.min(LANES - 1, Math.floor(rank * LANES / times.length)); });
  // no more than 3 of the same lane in a row
  for (let i = 3; i < lane.length; i++)
    if (lane[i] === lane[i - 1] && lane[i] === lane[i - 2] && lane[i] === lane[i - 3])
      lane[i] = lane[i] === 0 ? 1 : lane[i] === LANES - 1 ? LANES - 2 : lane[i] + (i % 2 ? 1 : -1);  // step to a neighbor lane
  return times.map((t, i) => ({ t, lane: lane[i] }));
}

export class Game {
  constructor(notes) {
    this.notes = notes.map(n => ({ ...n, done: null }));   // done: 'perfect' | 'good' | 'miss'
    this.finished = false; this.skipped = 0;
    this.score = 0; this.combo = 0; this.maxCombo = 0;
    this.counts = { perfect: 0, good: 0, miss: 0 };
    this.pressed = new Array(LANES).fill(-9);
    this.flash = null;                                      // { text, t, lane }
    this.next = 0;                                          // first note not yet judged
  }
  // Start mid-song (after a seek): earlier notes are skipped, not counted as misses.
  skipTo(t) {
    while (this.next < this.notes.length && this.notes[this.next].t < t + 0.05) {
      this.notes[this.next++].done = 'skip';
      this.skipped++;
    }
  }
  get mult() { return Math.min(4, 1 + Math.floor(this.combo / 10)); }

  judge(note, kind, t) {
    note.done = kind; this.counts[kind]++;
    if (kind === 'miss') this.combo = 0;
    else { this.combo++; this.score += (kind === 'perfect' ? 100 : 50) * this.mult; }
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    const text = kind === 'good' ? (t < note.t ? 'EARLY' : 'LATE') : kind.toUpperCase();
    this.flash = { text, t, lane: note.lane };
  }

  press(lane, t) {
    if (this.finished) return;
    // A press can land between animation frames. Apply older misses first.
    this.update(t);
    this.pressed[lane] = t;
    let best = null;
    for (let i = this.next; i < this.notes.length && this.notes[i].t <= t + GOOD + EPS; i++) {
      const n = this.notes[i];
      if (!n.done && n.lane === lane && Math.abs(n.t - t) <= GOOD + EPS && (!best || Math.abs(n.t - t) < Math.abs(best.t - t))) best = n;
    }
    if (best) this.judge(best, Math.abs(best.t - t) <= PERFECT + EPS ? 'perfect' : 'good', t);
    else { this.combo = 0; this.flash = { text: 'OOPS', t, lane }; }  // pressed with no note there
  }

  update(t) {
    if (this.finished) return;
    while (this.next < this.notes.length && this.notes[this.next].t < t - GOOD - EPS) {
      const n = this.notes[this.next++];
      if (!n.done) this.judge(n, 'miss', t);
    }
  }

  // Playback can stop before the last note's grace period expires. Finalize
  // it once, excluding any reference-file notes beyond the playable video.
  finish(t) {
    if (this.finished) return;
    this.finished = true;
    while (this.next < this.notes.length) {
      const note = this.notes[this.next++];
      if (note.done) continue;
      if (note.t <= t + EPS) this.judge(note, 'miss', t);
      else note.done = 'outside'; // Duration became known late. Only seeking counts as practice.
    }
  }

  get grade() {
    const a = this.accuracy;
    return a >= 0.95 ? 'S' : a >= 0.85 ? 'A' : a >= 0.7 ? 'B' : a >= 0.5 ? 'C' : 'D';
  }

  get accuracy() {
    const total = this.counts.perfect + this.counts.good + this.counts.miss;
    return total ? (this.counts.perfect + 0.5 * this.counts.good) / total : 0;
  }

  // Lane under a click/tap at canvas x (only near the hit line matters).
  laneAt(x, W) { const g = geom(W, 0); return Math.max(0, Math.min(LANES - 1, Math.floor((x - (W / 2 - g.bot / 2)) / (g.bot / LANES)))); }

  draw(g, W, H, t) {
    const G = geom(W, H);
    // The canvas is scaled down on small screens. Keep labels readable.
    const scale = Math.max(1, Math.min(2, 700 / g.canvas.clientWidth));
    // highway
    const grad = g.createLinearGradient(0, G.top, 0, G.hit);
    grad.addColorStop(0, '#0000'); grad.addColorStop(1, '#ffffff14');
    g.fillStyle = grad;
    poly(g, [G.at(0, 1), G.at(1, 1), G.at(1, -0.25), G.at(0, -0.25)]);
    g.strokeStyle = '#ffffff22'; g.lineWidth = 1;
    for (let k = 0; k <= LANES; k++) {
      g.beginPath(); g.moveTo(...G.at(k / LANES, 1)); g.lineTo(...G.at(k / LANES, 0)); g.stroke();
    }
    // beat lines scrolling down
    for (let i = this.next; i < this.notes.length && this.notes[i].t - t < LOOKAHEAD; i++) {
      const z = (this.notes[i].t - t) / LOOKAHEAD; if (z < 0) continue;
      g.strokeStyle = `#ffffff${z < 0.5 ? '18' : '0c'}`;
      g.beginPath(); g.moveTo(...G.at(0, z)); g.lineTo(...G.at(1, z)); g.stroke();
    }
    // hit targets
    for (let k = 0; k < LANES; k++) {
      const [x, y] = G.at((k + 0.5) / LANES, 0), r = G.bot / LANES * 0.36;
      const lit = Math.max(0, 1 - (t - this.pressed[k]) / 0.15);
      g.lineWidth = 4;
      g.strokeStyle = `hsl(${COLORS[k]} 90% ${55 + lit * 30}%)`;
      g.fillStyle = `hsl(${COLORS[k]} 90% 50% / ${0.15 + lit * 0.6})`;
      g.beginPath(); g.ellipse(x, y, r, r * 0.45, 0, 0, Math.PI * 2); g.fill(); g.stroke();
      g.fillStyle = '#fffa'; g.font = `bold ${16 * scale}px system-ui`; g.textAlign = 'center';
      g.fillText(KEY_LABELS[k], x, y + r * 0.45 + 18 * scale);
    }
    // notes, far ones first
    const vis = [];
    for (let i = this.next; i < this.notes.length && this.notes[i].t - t < LOOKAHEAD; i++) if (!this.notes[i].done) vis.push(this.notes[i]);
    for (let i = Math.max(0, this.next - 8); i < this.next; i++) {
      const n = this.notes[i];
      if (n.done === 'miss' && t - n.t < 0.23) vis.push(n);
    }
    vis.sort((a, b) => b.t - a.t);
    for (const n of vis) {
      const z = Math.max(-0.14, (n.t - t) / LOOKAHEAD);
      const [x, y] = G.at((n.lane + 0.5) / LANES, z), s = G.scale(z), r = G.bot / LANES * 0.32 * s;
      const miss = n.done === 'miss';
      g.fillStyle = miss ? '#555' : `hsl(${COLORS[n.lane]} 95% 58%)`;
      g.strokeStyle = miss ? '#333' : '#fff';
      g.lineWidth = 3 * s;
      g.beginPath(); g.ellipse(x, y, r, r * 0.45, 0, 0, Math.PI * 2); g.fill(); g.stroke();
    }
    // HUD
    g.textAlign = 'left'; g.fillStyle = '#fff'; g.font = `bold ${22 * scale}px system-ui`;
    g.fillText(`${this.score.toLocaleString()}`, 16, 30 * scale);
    g.font = `${16 * scale}px system-ui`;
    g.fillText(`Combo ${this.combo}`, 16, 52 * scale);
    g.fillStyle = ['#fff', '#7ef', '#7f9', '#fd5'][this.mult - 1];
    g.font = `bold ${28 * scale}px system-ui`; g.textAlign = 'right';
    g.fillText(`x${this.mult}`, W - 16, 34 * scale);
    if (this.flash && t - this.flash.t < 0.35) {
      const [x, y] = G.at((this.flash.lane + 0.5) / LANES, 0.18);
      g.textAlign = 'center'; g.font = `bold ${22 * scale}px system-ui`;
      g.fillStyle = { PERFECT: '#7f9', EARLY: '#7ef', LATE: '#7ef', MISS: '#f66', OOPS: '#f96' }[this.flash.text];
      g.fillText(this.flash.text, x, y);
    }
  }
}

// Perspective highway: z = 0 at the hit line, 1 at the far end.
function geom(W, H) {
  const top = H * 0.08, hit = H - 70, bot = Math.min(W * 0.62, 560), topW = bot * 0.28;
  const scale = z => 1 / (1 + 2.5 * Math.max(z, -0.2));
  const yAt = z => top + (hit - top) * ((scale(z) - scale(1)) / (1 - scale(1)));
  const wAt = z => topW + (bot - topW) * ((scale(z) - scale(1)) / (1 - scale(1)));
  return { top, hit, bot, topW, scale, at: (u, z) => [W / 2 + (u - 0.5) * wAt(z), yAt(z)] };
}
function poly(g, pts) { g.beginPath(); g.moveTo(...pts[0]); for (const p of pts.slice(1)) g.lineTo(...p); g.closePath(); g.fill(); }
