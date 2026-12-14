import { createStage } from './stage.js';
import { tapTempo, gridChart } from './youtube-beats.js';
import { mapGrid, realign } from './beat-map.js';
import { loadChart, storeChart, loadDelay, storeDelay, validChart } from './charts.js';
import { bindCalibration } from './calibrate.js';
import { parseSpotify, redirectUri, validClientId, savedClientId, signedIn, signIn, signOut, completeSignIn, accessToken } from './spotify-auth.js';

const $ = id => document.getElementById(id);
const say = text => ($('message').textContent = text);
const feedback = text => ($('feedback').textContent = text);
let player, deviceId, trackId, duration = 0, chart, taps = [], delay = loadDelay();

// Spotify reports a position only now and then. Count forward from the last report.
let base = 0, baseAt = 0;
const playerTime = () => Math.min(duration || Infinity, base + (clock.paused ? 0 : (performance.now() - baseAt) / 1000));
const clock = { paused: true, ended: false, get currentTime() { return playerTime() - delay / 1000; } };
const stage = createStage(clock);

function setChart(segments, persist = true) {
  try {
    const next = { offset: 0, segments };
    if (!validChart(next)) throw new Error('Use a tempo from 30 to 300 BPM.');
    stage.setTrack(mapGrid(segments, duration), gridChart);
    chart = next;
    $('tempo').value = segments[0].bpm;
    $('chartActions').hidden = false;
    feedback(!persist ? 'Restored your saved beat.' : storeChart(trackId, chart) ? 'Beat saved in this browser.' : 'Beat works in this tab only.');
  } catch (err) { feedback(err.message); }
}

function clearChart() {
  stage.setTrack(null);
  chart = null;
  taps = [];
  $('tempo').value = '';
  $('chartActions').hidden = true;
  feedback('');
}

function onState(state) {
  if (!state) {                                   // playback moved to another device
    clock.paused = true;
    return;
  }
  const track = state.track_window.current_track;
  if (!track) return;
  const id = track.linked_from?.id || track.id;
  const position = state.position / 1000;
  const before = playerTime();
  const changed = id !== trackId;
  const finished = !changed && state.paused && position === 0 && duration && duration - before < 1.5;
  // Small corrections are normal. A big one is a seek, or a replay after the results.
  const jumped = changed || (!finished && (clock.ended || Math.abs(position - before) > 0.25));
  duration = state.duration / 1000;
  clock.paused = state.paused;
  clock.ended = finished;
  base = finished ? duration : position;
  baseAt = performance.now();
  if (state.paused) taps = [];
  $('toggle').textContent = state.paused ? 'Play' : 'Pause';
  if (changed) {
    trackId = id;
    clearChart();
    $('track').textContent = `${track.name} · ${track.artists.map(a => a.name).join(', ')}`;
    $('tools').hidden = false;
    const saved = loadChart(id);
    if (saved) setChart(saved.segments, false);
    else feedback('Tap the beat at least four times.');
  } else if (jumped) {
    taps = [];
    stage.resetGame();
  }
}
// States arrive only on changes, so check for drift while playing.
setInterval(async () => {
  if (clock.paused || document.hidden) return;
  const asked = performance.now();
  const state = await player.getCurrentState();
  if (state && performance.now() - asked < 100) onState(state);
}, 2000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) stage.resetGame(); });

function loadSDK() {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    window.onSpotifyWebPlaybackSDKReady = resolve;
    script.onerror = () => reject(new Error('The Spotify player did not load. Check your connection and reload.'));
    script.src = 'https://sdk.scdn.co/spotify-player.js';
    document.head.append(script);
  });
}

async function connect() {
  say('Connecting to Spotify…');
  await loadSDK();
  player = new Spotify.Player({
    name: 'BeatSync AI', volume: 0.6,
    getOAuthToken: async done => { try { done(await accessToken()); } catch (err) { say(err.message); } },
  });
  player.addListener('ready', ({ device_id }) => { deviceId = device_id; $('load').hidden = false; say(''); });
  player.addListener('not_ready', () => { deviceId = null; say('The Spotify player went offline. Reload the page.'); });
  player.addListener('player_state_changed', onState);
  player.addListener('initialization_error', () => say('This browser cannot play Spotify. Try Chrome or Firefox with protected content turned on.'));
  player.addListener('authentication_error', () => say('Spotify rejected the sign-in. Forget the client ID and connect again.'));
  player.addListener('account_error', () => say('Spotify playback here needs a Premium account.'));
  player.addListener('playback_error', () => say('Spotify could not play this track. Try another one.'));
  if (!await player.connect()) throw new Error('The Spotify player could not connect. Reload the page.');
}

$('connect').addEventListener('submit', e => {
  e.preventDefault();
  const id = $('client').value.trim();
  if (!validClientId(id)) return say('A Spotify client ID is 32 letters and numbers.');
  signIn(id).catch(() => say('Could not start the sign-in. Open this page over HTTPS or at 127.0.0.1.'));
});
$('disconnect').onclick = () => { player?.disconnect(); signOut(); location.reload(); };

$('load').addEventListener('submit', async e => {
  e.preventDefault();
  const body = parseSpotify($('link').value);
  if (!body) return say('Use a Spotify song, album or playlist link.');
  if (!deviceId) return say('The Spotify player is not ready yet.');
  player.activateElement();                       // must run inside the click for autoplay rules
  say('Loading…');
  try {
    const play = async () => fetch('https://api.spotify.com/v1/me/player/play?device_id=' + encodeURIComponent(deviceId), {
      method: 'PUT', body: JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + await accessToken(), 'Content-Type': 'application/json' },
    });
    let res = await play();
    if (res.status === 404) {                     // a new device can take a moment to register
      await new Promise(done => setTimeout(done, 1500));
      res = await play();
    }
    const errors = { 401: 'Your Spotify sign-in expired. Connect again.', 404: 'Spotify could not find this item or the player. Try again.',
      403: 'Spotify refused. Check that the account has Premium and is added to the app in the Spotify dashboard.',
      429: 'Too many requests to Spotify. Wait a minute and try again.' };
    say(res.ok ? '' : errors[res.status] || `Spotify returned error ${res.status}.`);
  } catch (err) { say(err.message); }
});

$('toggle').onclick = () => player.togglePlay();
$('previous').onclick = () => player.previousTrack();
$('next').onclick = () => player.nextTrack();

// Read the time on press, as the game does. A click fires on release.
function onBeat(button, handler) {
  const run = () => clock.paused ? feedback('Press Play first.') : handler(clock.currentTime);
  button.addEventListener('pointerdown', e => { if (e.button === 0) run(); });
  button.addEventListener('keydown', e => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (!e.repeat) run();
  });
}
onBeat($('tap'), t => {
  const gap = t - taps.at(-1);
  if (gap > 2.1 || gap < 0) taps = [];
  else if (gap < 0.16) return;
  taps = [...taps, t].slice(-16);
  const fit = tapTempo(taps);
  if (fit) setChart([{ start: 0, ...fit }]);
  else feedback(taps.length < 4 ? `Keep tapping · ${taps.length} of 4` : 'Try a steady tempo from 30 to 300 BPM.');
});
onBeat($('align'), t => { taps = []; setChart(realign(chart.segments, t)); });
$('manual').addEventListener('submit', e => {
  e.preventDefault();
  taps = [];
  setChart([{ start: 0, bpm: $('tempo').valueAsNumber, anchor: clock.currentTime }]);
});
$('forget').onclick = () => { storeChart(trackId, null); clearChart(); };

function setDelay(ms) {
  delay = Math.max(-500, Math.min(500, Math.round(ms) || 0));
  $('delay').value = delay;
  storeDelay(delay);
  taps = [];
  stage.resetGame();
}
$('delay').value = delay;
$('delay').onchange = () => setDelay($('delay').valueAsNumber);
bindCalibration($('calibrate'), setDelay, () => player.pause());

$('redirect').textContent = redirectUri();
$('client').value = savedClientId();
try {
  await completeSignIn();
  $('setup').hidden = signedIn();
  $('disconnect').hidden = !signedIn() && !savedClientId();
  if (signedIn()) await connect();
} catch (err) {
  $('setup').hidden = signedIn();
  $('disconnect').hidden = !savedClientId();
  say(err.message);
}
