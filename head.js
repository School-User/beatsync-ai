import { watchFace } from './face.js';
import { HOME } from './spatial.js';

// Head tracking math. Input is the headphones' rotation vector in radians (x right, y forward, z up).
const mul = (a, b) => [
  a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
  a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
  a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
  a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
];
const conj = ([w, x, y, z]) => [w, -x, -y, -z];

export function quaternion([x, y, z]) {
  const angle = Math.hypot(x, y, z), s = angle < 1e-9 ? 0.5 : Math.sin(angle / 2) / angle;
  return [Math.cos(angle / 2), x * s, y * s, z * s];
}

// Where the head faces compared with the center pose, in radians: right and up are positive.
// Sideways tilt is ignored.
export function facing(q, center) {
  const [w, x, y, z] = mul(conj(center), q);
  const forward = [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
  return { right: Math.atan2(forward[0], forward[1]), up: Math.asin(Math.max(-1, Math.min(1, forward[2]))) };
}

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const FRESH = 500;                        // ms before an old reading stops counting
const TURNED = 0.09;                      // radians, about 5 degrees
// These behave like AirPods. The method and numbers come from Android's head tracking (Apache-2.0):
// media/libheadtracking and SpatializerPoseController.cpp.
const AHEAD = 120;                        // ms: Bluetooth sound is late, so aim where the head will be
const MAX_LEAD = 0.35;                    // radians, so a jerk cannot throw the sound far off
const STILL = 6000;                       // ms facing one way before that becomes the front
const STILL_RANGE = 10.5 * Math.PI / 180;
const GLIDE = 0.8 / 1000;                 // radians per ms

// Moves the front to where the head has settled, unless the webcam knows where the screen is.
export class Front {
  constructor() { this.reset(); }
  reset() {
    this.goal = this.front = 0;
    this.rest = this.last = null;
  }
  // Takes the direction from the starting front. Returns it from the current front.
  turn(right, now, screenKnown) {
    if (screenKnown) {
      this.goal = 0;
      this.rest = null;
    } else if (!this.rest || Math.abs(wrap(right - this.rest.right)) > STILL_RANGE) this.rest = { right, now };
    else if (now - this.rest.now >= STILL) {
      this.goal = right;
      this.rest = { right, now };
    }
    const step = GLIDE * (now - (this.last ?? now)), left = wrap(this.goal - this.front);
    this.front = wrap(this.front + Math.max(-step, Math.min(step, left)));
    this.last = now;
    return wrap(right - this.front);
  }
}

const AVERAGE_HEAD = 15.3;                // cm, also the size the 3D sound filters were measured on

// Follows where the listener is and how big their head is, from the webcam.
export class Place {
  constructor() { this.reset(); }
  reset() {
    this.home = this.seen = this.last = null;
    this.at = { ...HOME };
    this.widths = [];
  }
  recenter() { this.home = this.seen; }
  fromFace(look) {
    this.seen = look && { x: look.x, toward: look.toward };
    this.home ??= this.seen;
    // Only a straight look shows the full width. The middle of many looks hides bad ones.
    if (look && Math.abs(look.right) < 0.17 && Math.abs(look.up) < 0.25 && look.head > 11 && look.head < 20) {
      this.widths = [...this.widths, look.head].slice(-100);
    }
  }
  get head() {
    return this.widths.length < 20 ? null : [...this.widths].sort((a, b) => a - b)[this.widths.length >> 1];
  }
  // Smoothed. With no face in view, it slowly returns to the starting place.
  step(now) {
    const limit = cm => Math.max(-0.4, Math.min(0.4, cm / 100));
    const to = this.seen ? { x: limit(this.seen.x - this.home.x), toward: limit(this.seen.toward - this.home.toward) } : HOME;
    const fit = this.head ? Math.max(0.85, Math.min(1.15, this.head / AVERAGE_HEAD)) : 1;
    const k = 1 - Math.exp(-(now - (this.last ?? now)) / (this.seen ? 250 : 1500));
    const go = (from, end) => from + (end - from) * k;
    this.last = now;
    return this.at = { x: go(this.at.x, to.x), toward: go(this.at.toward, to.toward), fit: go(this.at.fit, fit) };
  }
}

// Combines both sensors. Headphones are quick but have no idea where the screen is, and drift.
// The webcam knows where the screen is, but is slower and loses the face on big turns.
// So the headphones lead, and the webcam slowly pulls them to the true direction.
export class Fusion {
  constructor() { this.reset(); }
  reset() {
    this.head = this.cam = this.mark = null;
    this.recent = [];
    this.offset = { right: 0, up: 0 };
    this.zero = { right: 0, up: 0 };      // webcam direction that counts as straight ahead
    this.agree = 0;                       // below zero: the sensors turn opposite ways
  }
  restartHead() {
    this.head = this.mark = null;
    this.recent = [];
    this.offset = { right: 0, up: 0 };
    this.agree = 0;
  }
  recenter() {
    if (this.cam) this.zero = { right: this.cam.right, up: this.cam.up };
    this.restartHead();
  }
  fromHead({ right, up }, now) {
    this.head = { right, up, now };
    this.recent = [...this.recent.filter(r => now - r.now < 150), this.head];
  }
  // How far the head will turn before the sound arrives: the slope of a line through the last readings.
  lead() {
    let n = 0, t = 0, a = 0, tt = 0, ta = 0;
    for (const r of this.recent) {
      const dt = r.now - this.head.now, da = wrap(r.right - this.head.right), w = Math.exp(dt / 60);
      n += w; t += w * dt; a += w * da; tt += w * dt * dt; ta += w * dt * da;
    }
    const spread = n * tt - t * t;
    if (this.recent.length < 4 || spread < 1) return 0;
    return Math.max(-MAX_LEAD, Math.min(MAX_LEAD, AHEAD * (n * ta - t * a) / spread));
  }

  // Returns true when the headphones' directions turn out to be reversed.
  fromFace(look, now) {
    if (!look) return false;
    this.cam = { ...look, now };
    if (!this.head || now - this.head.now > FRESH) return false;
    const right = wrap(look.right - this.zero.right), up = look.up - this.zero.up;
    const pull = this.mark ? 0.05 : 1;    // the first time, jump straight to the webcam
    this.offset.right += pull * wrap(right - this.head.right - this.offset.right);
    this.offset.up += pull * (up - this.head.up - this.offset.up);

    if (!this.mark || now - this.mark.now > 2 * FRESH) this.mark = { head: this.head.right, cam: right, now };
    else if (now - this.mark.now > 300) {
      const h = wrap(this.head.right - this.mark.head), c = wrap(right - this.mark.cam);
      if (Math.abs(h) > TURNED && Math.abs(c) > TURNED) this.agree = Math.min(0.03, this.agree + h * c);
      this.mark = { head: this.head.right, cam: right, now };
    }
    return this.agree < -0.03;
  }
  // The best direction right now, or null if neither sensor has a recent reading.
  look(now) {
    if (this.head && now - this.head.now <= FRESH) {
      return { right: wrap(this.head.right + this.lead() + this.offset.right), up: this.head.up + this.offset.up, by: 'headphones' };
    }
    if (this.cam && now - this.cam.now <= FRESH) {
      return { right: wrap(this.cam.right - this.zero.right), up: this.cam.up - this.zero.up, by: 'webcam' };
    }
    return null;
  }
}

// Adds the head tracking controls.
// With sensor off, only the webcam is used. The headphone sensor needs a local server.
export function bindHead(button, spatial, onLook, { sensor = true } = {}) {
  const box = document.createElement('div');
  box.className = 'row';
  box.hidden = true;
  box.innerHTML = `<button type="button">Recenter</button>
    <label><input type="checkbox"> Reverse</label>
    <button type="button" aria-pressed="false">Use webcam</button><span class="note" role="status"></span>`;
  button.after(box);
  const [recenter, reverse, webcam, note] = box.querySelectorAll('button, input, .note');
  if (!sensor) reverse.parentElement.hidden = webcam.hidden = true;
  const key = 'beatsync:head-reverse';
  try { reverse.checked = localStorage.getItem(key) === '1'; } catch {}
  let source, center, smooth, camera, message = '', faceNote = '';
  const fusion = new Fusion(), front = new Front(), place = new Place();

  function aim(look) {
    onLook(look);
    spatial.turn(look.right, place.step(performance.now()));
  }
  function show() {
    const now = performance.now(), look = fusion.look(now);
    if (!look) {
      smooth = null;
      note.textContent = [message, faceNote].filter(Boolean).join(' ');
      return aim({ right: 0, up: 0 });
    }
    // Average as vectors, so passing straight behind does not swing through the front.
    const seen = fusion.cam && now - fusion.cam.now <= FRESH;
    const facingTo = front.turn(look.right, now, seen);
    const target = [Math.sin(facingTo), Math.cos(facingTo), look.up];
    smooth = smooth ? smooth.map((v, i) => v + (target[i] - v) * 0.4) : target;
    const right = Math.atan2(smooth[0], smooth[1]), turn = Math.round(right * 180 / Math.PI);
    const both = look.by === 'headphones' && seen;
    note.textContent = `Tracking with ${both ? 'headphones and webcam' : look.by} · ${Math.abs(turn)}° ${turn < 0 ? 'left' : 'right'}` +
      (seen && place.head ? ` · fitted to your head, about ${place.head.toFixed(1)} cm wide` : '') + (faceNote ? ` · ${faceNote}` : '');
    aim({ right, up: smooth[2] });
  }
  function setReverse(on) {
    reverse.checked = on;
    center = null;                        // the sensor's directions changed, so measure from here
    fusion.restartHead();
    front.reset();
    try { localStorage.setItem(key, on ? '1' : '0'); } catch {}
  }
  async function setWebcam(on) {
    webcam.setAttribute('aria-pressed', on);
    camera?.abort();
    camera = null;
    fusion.cam = null;
    place.reset();
    fusion.zero = { right: 0, up: 0 };
    faceNote = '';
    if (!on) return;
    const mine = camera = new AbortController();
    faceNote = 'Starting webcam…';
    show();
    try {
      await watchFace(look => {
        faceNote = look ? '' : 'No face in view.';
        place.fromFace(look);
        if (fusion.fromFace(look, performance.now())) setReverse(!reverse.checked);
        show();
      }, mine.signal);
    } catch (err) {
      if (mine.signal.aborted) return;
      webcam.setAttribute('aria-pressed', false);
      camera = null;
      faceNote = err.name === 'NotAllowedError' ? 'Webcam blocked. Allow it in the browser and try again.'
        : err.name === 'NotFoundError' || err.name === 'NotReadableError' ? 'No free webcam found.'
        : 'Face tracking could not load. Check your connection.';
      show();
      if (!sensor) {                      // nothing else can track, so switch off but keep the reason on screen
        button.setAttribute('aria-pressed', false);
        spatial.set('head', false);
      }
    }
  }
  function set(on) {
    button.setAttribute('aria-pressed', on);
    box.hidden = !on;
    source?.close();
    source = center = smooth = null;
    setWebcam(false);
    fusion.reset();
    front.reset();
    spatial.set('head', on);
    aim({ right: 0, up: 0 });
    if (!on) return;
    if (!sensor) {
      message = '';
      return setWebcam(true);
    }
    message = 'Looking for headphones…';
    show();
    source = new EventSource('head');
    source.onerror = () => { message = 'The local demo server stopped. Start demo.py again.'; show(); };
    source.onmessage = ({ data }) => {
      const { say, r } = JSON.parse(data);
      if (say) {
        message = say;
        center = null;                    // the sensor may restart from a new zero
        fusion.restartHead();
        front.reset();
        return show();
      }
      let q = quaternion(r);
      if (reverse.checked) q = conj(q);
      center ??= q;
      fusion.fromHead(facing(q, center), performance.now());
      show();
    };
  }
  button.addEventListener('click', () => set(button.getAttribute('aria-pressed') !== 'true'));
  webcam.addEventListener('click', () => setWebcam(webcam.getAttribute('aria-pressed') !== 'true'));
  recenter.addEventListener('click', () => { center = smooth = null; fusion.recenter(); front.reset(); place.recenter(); });
  reverse.addEventListener('change', () => setReverse(reverse.checked));
}
