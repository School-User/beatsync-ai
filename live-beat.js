// Find beats in live sound. Feed it a loudness from 0 to 1 each frame. A jump in loudness well
// above the recent average is a beat. The tempo comes from how often the jumps repeat.
const RATE = 50, SECONDS = 8, SIZE = RATE * SECONDS;

export class LiveBeat {
  constructor() {
    this.jumps = new Float32Array(SIZE);   // ring buffer, one slot per 20 ms
    this.slot = null;
    this.last = null;
    this.lastBeat = -1;
    this.lastTempo = 0;
    this.bpm = null;
  }

  // Returns true on a beat. t is in seconds and must not go backwards.
  push(t, level) {
    const slot = Math.floor(t * RATE);
    if (this.slot === null || slot - this.slot > SIZE) { this.jumps.fill(0); this.start = t; }
    else for (let i = this.slot + 1; i <= slot; i++) this.jumps[i % SIZE] = 0;
    this.slot = slot;
    const jump = this.last === null ? 0 : Math.max(0, level - this.last);
    this.last = level;

    let sum = 0, squares = 0;
    const recent = RATE * 1.5;
    for (let i = 1; i <= recent; i++) {
      const v = this.jumps[(slot - i + SIZE * 2) % SIZE];
      sum += v; squares += v * v;
    }
    const mean = sum / recent, spread = Math.sqrt(Math.max(0, squares / recent - mean * mean));
    this.jumps[slot % SIZE] = Math.max(this.jumps[slot % SIZE], jump);
    if (t - this.lastTempo > 0.5) { this.lastTempo = t; this.bpm = t - this.start > 4 ? this.tempo() : null; }

    const beat = jump > 0.03 && jump > mean + 1.5 * spread && t - this.lastBeat > 0.25;
    if (beat) this.lastBeat = t;
    return beat;
  }

  tempo() {
    // Oldest first, blurred a little because frames do not line up with slots.
    const raw = Array.from({ length: SIZE }, (_, i) => this.jumps[(this.slot + 1 + i) % SIZE]);
    const v = raw.map((x, i) => x + 0.5 * ((raw[i - 1] || 0) + (raw[i + 1] || 0)));
    const mean = v.reduce((a, b) => a + b, 0) / SIZE;
    for (let i = 0; i < SIZE; i++) v[i] -= mean;
    const match = lag => {
      let s = 0;
      for (let i = lag; i < SIZE; i++) s += v[i] * v[i - lag];
      return s / (SIZE - lag);
    };
    const power = match(0);
    if (power < 1e-6) return null;
    let best = 0, lag = 0;
    for (let l = Math.round(RATE * 60 / 180); l <= Math.round(RATE * 60 / 70); l++) {
      // Half and double tempo match too, so lean gently toward 120.
      const score = match(l) * Math.exp(-0.5 * (Math.log2(60 * RATE / l / 120) / 0.8) ** 2);
      if (score > best) { best = score; lag = l; }
    }
    if (!lag || match(lag) < 0.25 * power) return null;
    // One slot is several BPM wide. Measuring across four beats narrows it down.
    let four = 4 * lag;
    for (let l = 4 * lag - 4; l <= 4 * lag + 4; l++) if (match(l) > match(four)) four = l;
    return 60 * RATE * 4 / four;
  }
}
