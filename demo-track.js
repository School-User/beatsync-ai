// An original eight-bar synth exercise. Render the score into mono PCM so
// the normal player, seek controls and AI can all use the same recording.
export function demoTrack() {
  const rate = 24000, duration = 18, beat = 0.5;
  const samples = new Float32Array(rate * duration);
  const ticks = Array.from({ length: 32 }, (_, i) => 1 + i * beat);
  const tau = 2 * Math.PI;
  const hz = note => 440 * 2 ** ((note - 69) / 12);
  let seed = 31;
  function noise() {
    seed = Math.imul(seed, 1664525) + 1013904223 | 0;
    return seed / 2147483648;
  }
  function mix(start, length, wave) {
    const at = Math.round(start * rate);
    for (let j = 0; j < length * rate && at + j < samples.length; j++) {
      const t = j / rate;
      samples[at + j] += wave(t) * Math.min(1, (length - t) * 100);
    }
  }
  function pluck(start, note, volume, decay) {
    const f = tau * hz(note);
    mix(start, 0.65, t => volume * Math.min(1, t * 220) * Math.exp(-t * decay) *
      (Math.sin(f * t) + 0.3 * Math.sin(f * 2.003 * t) + 0.12 * Math.sin(3 * f * t)));
  }
  const chords = [[38, 57, 60, 65], [34, 53, 57, 62], [41, 57, 60, 64], [36, 55, 60, 64]];
  const tune = [74, 77, 81, 79, 77, 74, 72, 69, 72, 76, 77, 81, 79, 76, 72, 74];
  pluck(0, 69, 0.12, 5);
  pluck(0.5, 72, 0.14, 5);
  ticks.forEach((start, i) => {
    const [bass, ...chord] = chords[Math.floor(i / 4) % 4];
    // Kick with a descending pitch, backbeat snare, off-beat hi-hats.
    mix(start, 0.38, t => 0.64 * Math.exp(-12 * t) * Math.sin(tau * (50 * t + 3 * (1 - Math.exp(-40 * t)))));
    if (i % 2) mix(start, 0.19, t => 0.32 * Math.exp(-20 * t) * (noise() + 0.5 * Math.sin(tau * 188 * t)));
    let previous = 0;
    mix(start + 0.25, 0.13, t => {
      const n = noise(), high = n - previous;
      previous = n;
      return 0.095 * high * Math.exp(-t * (i % 4 === 2 ? 24 : 60));
    });
    pluck(start + 0.06, bass, 0.32, 5);
    pluck(start + 0.25, bass + 12, 0.13, 11);
    chord.forEach((n, j) => pluck(start + 0.25 + j * 0.008, n, 0.089, 8));
    pluck(start, tune[i % 16], 0.16, 6);
    if (i >= 16 && i % 4 !== 3) pluck(start + 0.375, tune[i % 16] + 12, 0.09, 14);
  });

  const data = new ArrayBuffer(44 + samples.length * 2);
  const out = new DataView(data);
  const word = (i, text) => [...text].forEach((c, j) => out.setUint8(i + j, c.charCodeAt(0)));
  const u16 = (i, n) => out.setUint16(i, n, true);
  const u32 = (i, n) => out.setUint32(i, n, true);
  word(0, 'RIFF'); u32(4, data.byteLength - 8); word(8, 'WAVEfmt ');
  u32(16, 16); u16(20, 1); u16(22, 1); u32(24, rate); u32(28, rate * 2);
  u16(32, 2); u16(34, 16); word(36, 'data'); u32(40, data.byteLength - 44);

  const energyRate = 50, window = rate / energyRate;
  const energy = new Float32Array(duration * energyRate);
  const bright = new Float32Array(energy.length);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const frame = Math.floor(i / window), x = Math.tanh(samples[i]);
    out.setInt16(44 + i * 2, x * 30000, true);
    energy[frame] += x * x;
    peak = Math.max(peak, energy[frame]);
    if (i && (x >= 0) !== (samples[i - 1] >= 0)) bright[frame] += 1 / window;
  }
  for (let i = 0; i < energy.length; i++) energy[i] = Math.sqrt(energy[i] / peak);
  const file = new File([data], 'Neon Loop.wav', { type: 'audio/wav' });
  return { file, score: { duration, bpm: 120, ticks, energy, bright, energyRate } };
}

// The local demo never needs the CDN or a user file.
if (typeof self !== 'undefined' && typeof document === 'undefined') {
  self.onmessage = () => {
    const { file, score } = demoTrack();
    self.postMessage({ file, score }, [score.energy.buffer, score.bright.buffer]);
  };
}
