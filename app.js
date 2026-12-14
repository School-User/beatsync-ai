import { bindTrack } from './track.js';
import { createStage } from './stage.js';
import { bindHead } from './head.js';
import { createSpatial } from './spatial.js';
import { bindSurround } from './surround.js';
import { bindSpotifySurround } from './spotify-surround.js';

const $ = id => document.getElementById(id);
const audio = $('audio');
const spatial = createSpatial(audio);
let surround, copy = null;             // copy: server id of the loaded song, if it came from Music
// The 3D sound arrives a little late, so the lights and game wait for it.
const clock = {
  get currentTime() { return Math.max(0, audio.currentTime - (audio.ended ? 0 : spatial.delay())); },
  get paused() { return audio.paused; },
  get ended() { return audio.ended; },
  get seeking() { return audio.seeking; },
};
const stage = createStage(clock, () => {
  audio.currentTime = 0;
  return audio.play();
});
let A = null;
audio.addEventListener('seeked', stage.resetGame);
audio.addEventListener('play', () => { if (audio.currentTime < 0.5) stage.resetGame(); });

let demo, request;                     // request: the Spotify pick still being opened
const load = bindTrack($('file'), audio, {
  status: message => ($('status').textContent = message),
  cancel: $('cancel'),
  reset(file) {
    request = copy = null;
    surround?.clear();
    $('filename').textContent = file.name;
    A = null;
    $('results').style.display = 'none';
    $('real').value = '';
    audio.hidden = true;
    stage.setTrack(null);
  },
  ready(beats) {
    A = beats;
    $('results').style.display = 'grid';
    $('bpm').textContent = A.bpm.toFixed(1);
    const preset = beats === demo?.score;
    $('demo-info').hidden = !preset;
    $('compare').hidden = $('tracker').hidden = $('mood-title').hidden = preset;
    $('conf').textContent = A.confidence?.toFixed(2) ?? '–';
    if (preset) {
      $('moods').innerHTML = '<strong>Play the demo</strong><p>Choose Rhythm game or Light show, then press play.</p><p class="note">The demo uses its own beat chart and default colors. Choose Analyze demo with AI for mood scores and a new chart.</p>';
    } else {
      $('moods').textContent = 'You can start playing while the models run.';
    }
    updateError();
    audio.hidden = false;
    stage.setTrack(A);
    surround?.ready(copy);
  },
  moods(scores) {
    A.moods = scores;
    if (!scores) {
      $('moods').textContent = 'Using the default light color.';
      return;
    }
    $('moods').innerHTML = Object.entries(scores).map(([k, v]) =>
      `<div class="bar"><span>${k}</span><div><i style="width:${v * 100}%"></i></div><span>${Math.round(v * 100)}%</span></div>`).join('');
  },
});

// BPM accuracy test: compare with the song's real BPM.
function updateError() {
  const real = parseFloat($('real').value);
  if (!A || !real) return ($('err').textContent = '');
  const pct = Math.round((A.bpm - real) / real * 1000) / 10;
  // Beat trackers often lock onto half or double tempo, which still "feels" right.
  const octave = [0.5, 2].some(m => Math.abs(A.bpm * m - real) / real < 0.04) ? ' (half/double tempo)' : '';
  $('err').textContent = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% off${octave}`;
}
$('real').addEventListener('input', updateError);

// Prepare once in the background. Never replace an uploaded track until
// the user chooses the sample. Once ready, the demo works without a network.
const synth = new Worker(new URL('./demo-track.js', import.meta.url), { type: 'module' });
synth.onmessage = ({ data }) => {
  demo = data;
  synth.terminate();
  $('demo').disabled = false;
  $('demo').textContent = 'Try demo';
  if (location.hash === '#demo' && !$('file').files.length) $('demo').click();
};
synth.onerror = () => {
  synth.terminate();
  $('demo').textContent = 'Demo unavailable';
};
synth.postMessage('prepare');
$('demo').onclick = () => {
  $('file').value = '';
  load(demo.file, { preset: demo.score });
};
$('analyze-demo').onclick = () => {
  load(demo.file, { fallback: demo.score });
  $('real').value = demo.score.bpm;
};

// The local demo server adds a Spotify song picker. It returns the id of the user's
// own copy in Music, so the AI analyzes that file. No Spotify audio is used.
if (location.origin === 'http://127.0.0.1:18763') {
  const origin = 'http://127.0.0.1:18764';
  const choose = document.createElement('button');
  choose.className = 'spotify-pick';
  choose.textContent = 'Choose from Spotify';
  const chooser = document.createElement('dialog');
  chooser.className = 'chooser';
  chooser.innerHTML = `<div class="row" style="justify-content:space-between;margin:0 0 8px"><strong>Choose from Spotify</strong><button>Close</button></div>
    <iframe title="Spotify songs"></iframe>`;
  $('choose').append(choose);
  const head = $('face');                // here it can also use the headphone sensor
  head.textContent = 'Head tracking';
  head.parentElement.querySelector('.note').textContent = 'Use headphones. The song stays at the screen and the lights follow where you look. Webcam video stays on this computer.';
  const tools = document.createElement('div');
  tools.className = 'row';
  head.parentElement.append(tools);
  const live = document.createElement('button');
  live.textContent = 'Spotify surround';
  live.setAttribute('aria-pressed', 'false');
  const liveNote = document.createElement('span');
  liveNote.className = 'note';
  liveNote.setAttribute('role', 'status');
  const spotify = bindSpotifySurround(live, liveNote, () => audio.pause());
  bindHead(head, { set: spatial.set, turn(right, at) { spatial.turn(right, at); spotify.turn(right, at); } }, stage.look);
  const around = document.createElement('button');
  around.textContent = 'Surround';
  around.setAttribute('aria-pressed', 'false');
  const aroundNote = document.createElement('span');
  aroundNote.className = 'note';
  aroundNote.setAttribute('role', 'status');
  tools.append(around, aroundNote, live, liveNote);
  surround = bindSurround(around, aroundNote, audio, spatial);
  document.body.append(chooser);
  const frame = chooser.querySelector('iframe');
  chooser.querySelector('button').onclick = () => chooser.close();
  choose.onclick = () => {
    if (!frame.src) frame.src = origin + '/#deck-S';       // S for stage; the DJ page uses A and B
    chooser.showModal();
  };
  // Only one player at a time. The app on this laptop needs no sign-in. The picker also reaches other devices.
  audio.addEventListener('play', () => {
    fetch('spotify-surround/pause').catch(() => {});
    if (frame.src) frame.contentWindow.postMessage('pause-spotify', origin);
  });
  window.addEventListener('message', async ({ origin: from, source, data }) => {
    if (from !== origin || source !== frame.contentWindow) return;
    if (data === 'pause-decks') return audio.pause();
    if (data?.deck !== 'S' || typeof data.load !== 'string' || typeof data.title !== 'string') return;
    chooser.close();
    const mine = request = {};
    $('status').textContent = 'Opening your copy...';
    try {
      const res = await fetch('library/' + encodeURIComponent(data.load));
      if (!res.ok) throw new Error();
      const file = new File([await res.blob()], data.title);
      if (request !== mine) return;                        // another song was chosen meanwhile
      $('file').value = '';
      load(file);
      copy = data.load;                    // after load, which clears it
    } catch {
      if (request === mine) $('status').textContent = 'Could not open that song. Choose it again.';
    }
  });
} else {
  bindHead($('face'), spatial, stage.look, { sensor: false });
}
