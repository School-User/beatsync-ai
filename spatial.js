// Plays the song through virtual speakers around the listener, for headphones.
const DEG = Math.PI / 180;
// Channel order of a 5.1 file: left, right, center, subwoofer, back left, back right.
const STEREO = [-30, 30, 0, null, -120, 120];
const SURROUND = [-50, 50, 0, null, -130, 130];
// The 3D effect boosts some pitches and distorts loud songs, so turn them down first.
export const LEVEL = { stereo: 0.22, surround: 0.28 };
const STEADY = DEG;                       // ignore head movement under one degree

// Position of a virtual speaker for a Web Audio listener looking along -z. Turning the
// head right moves the speaker left by the same angle, so the song seems to stay put.
export function speaker(angle, right) {
  const a = angle - right;
  return [Math.sin(a), 0, -Math.cos(a)];
}

// A short echo, as in a living room. Without one, headphones sound like they play inside your head.
function echo(ctx) {
  const n = Math.round(ctx.sampleRate * 0.3), buffer = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = Math.round(ctx.sampleRate * 0.008); i < n; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-7 * i / n);
  }
  return buffer;
}

export function buildSpeakers(ctx, destination = ctx.destination) {
  // 'speakers' keeps stereo songs on the front pair and puts mono songs in the center.
  const input = new GainNode(ctx, { channelCount: 6, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
  const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 6 });
  const room = new ConvolverNode(ctx, { buffer: echo(ctx) }), wet = new GainNode(ctx, { gain: 0 });
  // Low notes have no direction, so the subwoofer goes to both ears.
  const sub = new GainNode(ctx, { gain: 1 });
  input.connect(split);
  split.connect(sub, 3);
  sub.connect(destination);
  room.connect(new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 5000 })).connect(wet).connect(destination);
  const panners = STEREO.map((angle, i) => {
    if (angle === null) return null;
    const p = new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'linear', rolloffFactor: 0 });
    split.connect(p, i);
    p.connect(destination);
    p.connect(room);
    return p;
  });
  let angles = STEREO, right = 0;
  function place(jump) {
    panners.forEach((p, i) => {
      if (!p) return;
      const at = speaker(angles[i] * DEG, right);
      [p.positionX, p.positionY, p.positionZ].forEach((axis, k) => {
        if (jump) axis.value = at[k]; else axis.setTargetAtTime(at[k], ctx.currentTime, 0.02);
      });
    });
  }
  const speakers = {
    input,
    surround(on) {
      angles = on ? SURROUND : STEREO;
      input.gain.value = on ? LEVEL.surround : LEVEL.stereo;
      wet.gain.value = on ? 0.35 : 0;
      place(true);
    },
    turn(to) {
      if (Math.abs(to - right) < STEADY) return;
      right = to;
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
    turn: right => speakers?.turn(right),
    // Web Audio adds delay the <audio> clock does not know about. Lights and notes wait for it.
    delay: () => ctx ? (ctx.baseLatency || 0) + (ctx.outputLatency || 0) : 0,
  };
}
