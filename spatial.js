// Plays the song through virtual speakers around the listener, for headphones.
const DEG = Math.PI / 180;
// Channel order of a 5.1 file: left, right, center, subwoofer, back left, back right.
const STEREO = [-30, 30, 0, null, -120, 120];
const SURROUND = [-50, 50, 0, null, -130, 130];
// Set by measuring real songs, so switching the 3D sound on keeps about the same loudness.
// A limiter catches the peaks, which would distort otherwise.
export const LEVEL = { stereo: 0.75, surround: 0.9 };
const ECHO = { stereo: 0, surround: 0.18 };
// The browser's 3D filters sound dull and boomy. These bring the tone back to the original's.
const TONE = [
  { type: 'peaking', frequency: 220, Q: 0.7, gain: -6 },
  { type: 'peaking', frequency: 1500, Q: 0.8, gain: 2.5 },
  { type: 'highshelf', frequency: 7000, gain: 8 },
];
const BEHIND = { type: 'highshelf', frequency: 2500, gain: 3 };     // speakers at the back are dullest
const STEADY = DEG;                       // ignore head movement under one degree

// Where the listener is: meters moved right and toward the screen, and head size compared with average.
export const HOME = { x: 0, toward: 0, fit: 1 };

// How a virtual speaker 1 m away sounds from there, so the song seems to stay put. Turning the head right
// moves it left. Leaning toward it makes it louder. A bigger head hears more difference between the ears,
// like a sound farther to the side. spotify_surround.py does the same.
export function hear(angle, right, { x, toward, fit } = HOME) {
  const dx = Math.sin(angle) - x, dz = Math.cos(angle) - toward;
  const a = Math.atan2(dx, dz) - right;
  const side = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, Math.asin(Math.sin(a)) * fit));
  return { angle: Math.cos(a) < 0 ? Math.PI - side : side, gain: 1 / Math.max(0.5, Math.hypot(dx, dz)) };
}

// Its position for a Web Audio listener looking along -z.
export function speaker(angle, right, at) {
  const a = hear(angle, right, at).angle;
  return [Math.sin(a), 0, -Math.cos(a)];
}

// The echo of a living room: a few separate bounces off the walls, then a fading blur. It differs
// between the ears. Without it, headphones sound like they play inside your head.
export function echo(rate, random = Math.random) {
  const n = Math.round(rate * 0.35), ears = [new Float32Array(n), new Float32Array(n)];
  const bounces = [[7, 0.5, 0.3], [11, 0.25, 0.45], [17, 0.35, 0.2], [23, 0.15, 0.3], [31, 0.25, 0.15], [41, 0.1, 0.2]];
  for (const [ms, left, right] of bounces) {
    ears[0][Math.round(ms / 1000 * rate)] += left;
    ears[1][Math.round((ms + 0.4) / 1000 * rate)] += right;
  }
  for (const ear of ears) {
    for (let i = Math.round(rate * 0.015); i < n; i++) {
      ear[i] += (random() * 2 - 1) * 0.03 * Math.exp(-6.9 * i / n) * Math.min(1, (i / rate - 0.015) / 0.02);
    }
  }
  return ears;
}

// Ignore movement under 1 cm, so a still listener changes nothing.
export const moved = (a, b) => Math.hypot(a.x - b.x, a.toward - b.toward) > 0.01 || Math.abs(a.fit - b.fit) > 0.005;

export function buildSpeakers(ctx, destination = ctx.destination) {
  // 'speakers' keeps stereo songs on the front pair and puts mono songs in the center.
  const input = new GainNode(ctx, { channelCount: 6, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
  const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 6 });
  const ears = echo(ctx.sampleRate), reply = ctx.createBuffer(2, ears[0].length, ctx.sampleRate);
  ears.forEach((ear, i) => reply.copyToChannel(ear, i));
  const room = new ConvolverNode(ctx, { buffer: reply, disableNormalization: true });
  const wet = new GainNode(ctx, { gain: 0 });
  // Every sound meets here: tone, then limiter, then a little safety margin.
  const sum = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit' });
  const limiter = new DynamicsCompressorNode(ctx, { threshold: -4, knee: 0, ratio: 20, attack: 0.001, release: 0.25 });
  const tone = TONE.map(t => new BiquadFilterNode(ctx, t));
  tone.reduce((from, to) => from.connect(to), sum).connect(limiter).connect(new GainNode(ctx, { gain: 0.95 })).connect(destination);
  // Low notes have no direction, so the subwoofer goes to both ears.
  const sub = new GainNode(ctx, { gain: 1 });
  input.connect(split);
  split.connect(sub, 3);
  sub.connect(sum);
  room.connect(new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 5000 })).connect(wet).connect(sum);
  const panners = STEREO.map((angle, i) => {
    if (angle === null) return null;
    const p = new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'linear', rolloffFactor: 0 });
    const near = new GainNode(ctx);
    split.connect(near, i);
    near.connect(p);
    const out = Math.abs(angle) > 90 ? p.connect(new BiquadFilterNode(ctx, BEHIND)) : p;
    out.connect(sum);
    out.connect(room);
    return { p, near };
  });
  let angles = STEREO, right = 0, where = HOME;
  function place(jump) {
    panners.forEach((speakerNodes, i) => {
      if (!speakerNodes) return;
      const { p, near } = speakerNodes, angle = angles[i] * DEG;
      const to = [...speaker(angle, right, where), hear(angle, right, where).gain];
      [p.positionX, p.positionY, p.positionZ, near.gain].forEach((knob, k) => {
        if (jump) knob.value = to[k]; else knob.setTargetAtTime(to[k], ctx.currentTime, 0.02);
      });
    });
  }
  const speakers = {
    input,
    surround(on) {
      angles = on ? SURROUND : STEREO;
      input.gain.value = on ? LEVEL.surround : LEVEL.stereo;
      wet.gain.value = on ? ECHO.surround : ECHO.stereo;
      place(true);
    },
    turn(to, at = HOME) {
      if (Math.abs(to - right) < STEADY && !moved(where, at)) return;
      right = to;
      where = at;
      place(false);
    },
  };
  speakers.surround(false);
  return speakers;
}

// Head tracking and surround share one sound path. It is used while either is on.
export function createSpatial(audio) {
  const on = { head: false, surround: false };
  let ctx, media, speakers;
  return {
    set(what, value) {
      on[what] = value;
      if (!ctx) {
        if (!value) return;
        ctx = new AudioContext();         // an <audio> can be wired up only once, so keep it
        media = ctx.createMediaElementSource(audio);
        speakers = buildSpeakers(ctx);
      }
      if (what === 'surround') speakers.surround(value);
      media.disconnect();
      media.connect(on.head || on.surround ? speakers.input : ctx.destination);
      ctx.resume();
    },
    turn: (right, at) => speakers?.turn(right, at),
    // Web Audio adds delay the <audio> clock does not know about. Lights and notes wait for it.
    delay: () => ctx ? (ctx.baseLatency || 0) + (ctx.outputLatency || 0) : 0,
  };
}
