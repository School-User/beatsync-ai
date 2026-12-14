// Light show for whatever the microphone hears. Sound is measured and dropped, never recorded or sent.
import { LiveBeat } from './live-beat.js';

const $ = id => document.getElementById(id);
const cv = $('cv'), g = cv.getContext('2d');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let ctx, stream, analyser, bins, beat, request = 0, frame;
let pulse = 0, hue = 300, peak = 0.2, before = 0;

async function start() {
  const id = ++request;
  $('listen').disabled = true;
  $('status').textContent = 'Allow the microphone when your browser asks.';
  let opened;
  try {
    if (!navigator.mediaDevices) throw Object.assign(new Error(), { name: 'Insecure' });
    // Voice filters would remove the music.
    opened = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    if (id !== request) return opened.getTracks().forEach(t => t.stop());
    stream = opened;
    ctx = new AudioContext();
    await ctx.resume();
    if (id !== request) return;
    analyser = new AnalyserNode(ctx, { fftSize: 2048, smoothingTimeConstant: 0, minDecibels: -95, maxDecibels: -25 });
    ctx.createMediaStreamSource(stream).connect(analyser);   // not connected to the speakers
    stream.getTracks()[0].onended = () => stop('The microphone was disconnected.');
    bins = new Uint8Array(analyser.frequencyBinCount);
    beat = new LiveBeat();
    peak = 0.2;
    cv.hidden = false;
    $('full').hidden = false;
    $('listen').textContent = 'Stop listening';
    $('listen').setAttribute('aria-pressed', 'true');
    $('status').textContent = 'Listening. Play a song near this device.';
    before = performance.now();
    frame = requestAnimationFrame(draw);
  } catch (err) {
    if (id !== request) return;
    stop({
      NotAllowedError: 'Microphone blocked. Allow it in your browser’s site settings, then try again.',
      NotFoundError: 'No microphone found.',
      Insecure: 'The microphone needs HTTPS or 127.0.0.1.',
    }[err.name] || 'Could not open the microphone. Another app may be using it.');
  } finally { $('listen').disabled = false; }
}

function stop(message = '') {
  request++;
  cancelAnimationFrame(frame);
  stream?.getTracks().forEach(t => t.stop());
  ctx?.close();
  stream = ctx = null;
  if (document.fullscreenElement) document.exitFullscreen();
  cv.hidden = $('full').hidden = true;
  $('listen').textContent = 'Start listening';
  $('listen').setAttribute('aria-pressed', 'false');
  $('bpm').textContent = '';
  $('status').textContent = message;
}

function band(from, to) {
  const width = ctx.sampleRate / analyser.fftSize;
  const a = Math.max(1, Math.round(from / width)), b = Math.max(a + 1, Math.round(to / width));
  let sum = 0;
  for (let i = a; i < b; i++) sum += bins[i];
  return sum / (b - a) / 255;
}

function draw(now) {
  frame = requestAnimationFrame(draw);
  const dt = Math.min(0.1, (now - before) / 1000);
  before = now;
  analyser.getByteFrequencyData(bins);
  // Small microphones barely hear deep bass, so include the snare and hi-hat range.
  const low = band(50, 250), high = band(2000, 7000);
  peak = Math.max(0.2, low, high, peak - dt * 0.03);         // adjusts to a quiet or loud room
  const hit = beat.push(now / 1000, (0.7 * low + 0.3 * high) / peak);
  pulse = hit ? 1 : pulse * Math.exp(-dt * 7);
  if (hit) hue = (hue + 23) % 360;
  $('bpm').textContent = beat.bpm ? `About ${Math.round(beat.bpm)} BPM` : '';

  const W = cv.width, H = cv.height, x = W / 2, y = H / 2, size = Math.min(W, H);
  const kick = calm.matches ? pulse * 0.25 : pulse;
  g.fillStyle = `hsl(${hue} 60% ${4 + kick * 9}%)`;
  g.fillRect(0, 0, W, H);
  const radius = size * (0.15 + 0.05 * kick + 0.05 * low / peak), bars = 72;
  g.lineCap = 'round';
  g.lineWidth = size * 0.009;
  for (let i = 0; i < bars; i++) {
    const p = i < bars / 2 ? i : bars - 1 - i;               // mirrored, bass at the bottom
    const from = 60 * 2 ** (p / (bars / 2) * 7);             // 60 Hz to 7.7 kHz
    const v = Math.min(1, band(from, from * 1.2) / peak) ** 2;
    const angle = Math.PI / 2 + (i + 0.5) / bars * Math.PI * 2;
    const r2 = radius * 1.12 + v * size * 0.26;
    g.strokeStyle = `hsl(${(hue + p * 4) % 360} 95% ${55 + kick * 15}%)`;
    g.beginPath();
    g.moveTo(x + Math.cos(angle) * radius * 1.1, y + Math.sin(angle) * radius * 1.1);
    g.lineTo(x + Math.cos(angle) * r2, y + Math.sin(angle) * r2);
    g.stroke();
  }
  g.fillStyle = `hsl(${hue} 100% ${45 + kick * 25}%)`;
  g.beginPath(); g.arc(x, y, radius, 0, Math.PI * 2); g.fill();
}

$('listen').onclick = () => (stream ? stop() : start());
$('full').onclick = () => $('stage').requestFullscreen?.().catch(() => {});
document.addEventListener('fullscreenchange', () => {
  const full = !!document.fullscreenElement;
  cv.width = full ? innerWidth : 900;
  cv.height = full ? innerHeight : 480;
});
addEventListener('pagehide', () => stop());
