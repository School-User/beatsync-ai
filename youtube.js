import { createStage } from './stage.js';
import { analyze } from './analyze.js';
import { parseLink, tapTempo, beatGrid, gridChart } from './youtube-beats.js';

const $ = id => document.getElementById(id);
let player, api, session = 0, timer;
let trackId, previousTime, previousFrame, taps = [], reference;
const clock = { currentTime: 0, paused: true, ended: false };
const stage = createStage(clock);

function loadAPI() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!api) api = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timeout);
      script.remove();
      api = null;
      reject(new Error('YouTube did not load. Check your connection or browser settings and try again.'));
    };
    const timeout = setTimeout(fail, 15000);
    window.onYouTubeIframeAPIReady = () => { clearTimeout(timeout); resolve(window.YT); };
    script.onerror = fail;
    script.src = 'https://www.youtube.com/iframe_api';
    document.head.append(script);
  });
  return api;
}

function clearReference() {
  reference?.abort();
  reference = null;
  $('reference').value = '';
  $('analysis').textContent = '';
}

function resetTrack() {
  clearReference();
  stage.setTrack(null);
  taps = [];
  previousTime = undefined;
  $('offset').value = 0;
  $('tempo').value = '';
  $('source').textContent = '';
  $('feedback').textContent = '';
  clock.currentTime = 0;
  clock.paused = true;
  clock.ended = false;
}

const errors = {
  2: 'YouTube did not recognize this link.',
  5: 'The player could not play this video on this browser.',
  100: 'This video is private or unavailable.',
  101: 'The owner disabled embedding. Try another recording or open it in YouTube Music.',
  153: 'YouTube could not identify this site. Use HTTP or HTTPS and allow the browser to send its referrer.',
};
errors[150] = errors[101];

$('load').addEventListener('submit', async e => {
  e.preventDefault();
  const link = parseLink($('link').value);
  if (!link) {
    $('message').textContent = 'Use a YouTube Music or YouTube song or playlist share link.';
    return;
  }
  const id = ++session;
  clearTimeout(timer);
  player?.destroy();
  player = null;
  trackId = null;
  resetTrack();
  $('tools').hidden = true;
  $('display').hidden = false;
  $('open').hidden = false;
  $('open').href = 'https://music.youtube.com/' + (link.list ? 'playlist?list=' + link.list : 'watch?v=' + link.videoId);
  $('message').textContent = 'Loading YouTube…';
  try {
    const YT = await loadAPI();
    if (session !== id) return;
    timer = setTimeout(() => {
      $('message').textContent = 'YouTube is taking longer than expected. You can retry or open the link directly.';
    }, 15000);
    player = new YT.Player('player', {
      width: '100%', height: '100%',
      ...(link.videoId ? { videoId: link.videoId } : {}),
      playerVars: { origin: location.origin, playsinline: 1,
        ...(link.list ? { listType: 'playlist', list: link.list } : {}) },
      events: {
        onReady() {
          if (session !== id) return;
          clearTimeout(timer);
          $('message').textContent = '';
          $('tools').hidden = false;
        },
        onStateChange({ data }) {
          if (session !== id) return;
          if (data === YT.PlayerState.PLAYING) {
            const current = player.getVideoUrl();
            const key = parseLink(current)?.videoId || player.getPlaylistIndex();
            if (trackId != null && trackId !== key) resetTrack();
            trackId = key;
            $('tools').hidden = false;
            $('message').textContent = '';
            if (document.hidden) player.pauseVideo();
          }
          clock.paused = data !== YT.PlayerState.PLAYING;
          clock.ended = data === YT.PlayerState.ENDED;
          if (clock.paused) taps = [];
        },
        onError({ data }) {
          if (session !== id) return;
          clearTimeout(timer);
          resetTrack();
          $('tools').hidden = true;
          $('message').textContent = errors[data] || 'YouTube cannot play this item here. Try another link.';
        },
      },
    });
  } catch (err) {
    if (session === id) $('message').textContent = err.message;
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && !clock.paused) player.pauseVideo();
});

// YouTube has no seeked event. Distinguish jumps from normal playback,
// including slower/faster playback rates and pauses while buffering.
function updateClock(now) {
  requestAnimationFrame(updateClock);
  if ($('tools').hidden) return;
  const t = player.getCurrentTime();
  if (!Number.isFinite(t)) return;
  clock.currentTime = t - Number($('offset').value) / 1000;
  const elapsed = (now - previousFrame) / 1000;
  if (previousTime != null && (t < previousTime - 0.2 ||
      t > previousTime + 0.5 + elapsed * player.getPlaybackRate())) {
    taps = [];
    stage.resetGame();
  }
  previousTime = t;
  previousFrame = now;
}
requestAnimationFrame(updateClock);

function setGrid(bpm, anchor) {
  try {
    const grid = beatGrid(bpm, anchor, player.getDuration());
    clearReference();
    $('offset').value = 0;
    clock.currentTime = player.getCurrentTime();
    stage.setTrack(grid, gridChart);
    $('tempo').value = bpm;
    $('source').textContent = `${bpm} BPM · manual`;
    $('feedback').textContent = '';
  } catch (err) { $('feedback').textContent = err.message; }
}

$('tap').addEventListener('click', () => {
  if (clock.paused) {
    $('feedback').textContent = 'Press play in YouTube before tapping.';
    return;
  }
  const t = player.getCurrentTime();
  const gap = t - taps.at(-1);
  if (gap > 2.1 || gap < 0) taps = [];
  else if (gap < 0.16) return;
  taps.push(t);
  taps = taps.slice(-16);
  const fit = tapTempo(taps);
  if (fit) setGrid(fit.bpm, fit.anchor);
  else $('feedback').textContent = taps.length < 4 ? `Keep tapping · ${taps.length} of 4` : 'Try a steady tempo from 30 to 300 BPM.';
});
$('manual').addEventListener('submit', e => {
  e.preventDefault();
  taps = [];
  setGrid($('tempo').valueAsNumber, player.getCurrentTime());
});
function adjust(change) {
  $('offset').value = Number($('offset').value) + change;
  clock.currentTime = player.getCurrentTime() - Number($('offset').value) / 1000;
  stage.resetGame();
}
$('early').onclick = () => adjust(-20);
$('late').onclick = () => adjust(20);
$('offset').onchange = () => adjust(0);

$('reference').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  reference?.abort();
  reference = new AbortController();
  const { signal } = reference;
  const status = message => ($('analysis').textContent = message);
  taps = [];
  let track;
  status('Decoding your recording…');
  try {
    const bytes = await file.arrayBuffer();
    signal.throwIfAborted();
    const buffer = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes);
    const result = await analyze(buffer, status, {
      signal,
      onBeats(beats) {
        track = beats;
        stage.setTrack(track);
        $('tempo').value = track.bpm.toFixed(1);
        $('source').textContent = `${track.bpm.toFixed(1)} BPM · local file`;
        $('feedback').textContent = '';
      },
    });
    if (signal.aborted) return;
    track.moods = result.moods;
    status(Object.entries(track.moods).map(([name, value]) => `${name} ${Math.round(100 * value)}%`).join(' · '));
  } catch (err) {
    if (signal.aborted) return;
    $('reference').value = '';
    status((track ? 'Mood unavailable. ' : 'File analysis failed. ') + err.message);
  }
});
