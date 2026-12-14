import { createStage } from './stage.js';
import { analyze } from './analyze.js';
import { parseLink, tapTempo, gridChart } from './youtube-beats.js';
import { activeSegment, mapGrid, realign } from './beat-map.js';
import { chartHash, readHash, loadChart, storeChart, loadDelay, storeDelay, validChart, MAX_SECTIONS } from './charts.js';
import { bindCalibration } from './calibrate.js';

const $ = id => document.getElementById(id);
let player, api, session = 0, timer;
let trackId, previousTime, previousFrame, taps = [], reference;
let chart, preview, pending, currentSection, offset = 0, delay = loadDelay();
$('delay').value = delay;
const clock = {
  currentTime: 0, paused: true, ended: false,
  // Express both media boundaries in chart time, including device latency.
  get startTime() { return songTime(0); },
  get endTime() { return songTime(player.getDuration() || Infinity); },
};
const stage = createStage(clock, () => {
  player.seekTo(0, true);
  player.playVideo();
});

// A shared link only prepares the form. Loading YouTube still takes a click,
// and previewing a chart cannot overwrite a local chart.
let shared = readHash(location.hash);
if (location.hash.startsWith('#chart=')) {
  $('shared').hidden = false;
  if (shared) {
    $('link').value = 'https://music.youtube.com/watch?v=' + shared.id;
    $('shared').textContent = 'Shared chart · Load the player to preview it. Save it to keep it in this browser.';
  } else $('shared').textContent = 'This chart link is invalid. You can still load a song below.';
}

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

function clearChart() {
  clearReference();
  stage.setTrack(null);
  taps = [];
  previousTime = undefined;
  chart = pending = null;
  preview = false;
  currentSection = -1;
  offset = 0;
  $('offset').value = 0;
  $('newBpm').value = '';
  $('saved').textContent = '';
  $('chartActions').hidden = $('changes').hidden = $('copyLink').hidden = true;
  $('tempo').value = '';
  $('source').textContent = '';
  $('feedback').textContent = '';
}
function resetTrack() {
  clearChart();
  trackId = null;
  clock.currentTime = 0;
  clock.paused = true;
  clock.ended = false;
}

const errors = {
  2: 'YouTube did not recognize this link.',
  5: 'YouTube stopped playback in this browser. Select Load player to retry or try another recording.',
  100: 'This video is private or unavailable.',
  101: 'The owner disabled embedding. Try another recording or open it in YouTube Music.',
  153: 'YouTube could not identify this site. Use HTTP or HTTPS and allow the browser to send its referrer.',
};
errors[150] = errors[101];

function showPlayerError(message) {
  const demo = document.createElement('a');
  demo.href = './#demo';
  demo.textContent = 'Play the built-in demo';
  $('message').replaceChildren(message + ' ', demo);
}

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
  resetTrack();
  if (shared && shared.id !== link.videoId) dismissShare();
  $('tools').hidden = true;
  $('display').hidden = false;
  $('open').hidden = false;
  $('open').href = 'https://music.youtube.com/' + (link.list ? 'playlist?list=' + link.list : 'watch?v=' + link.videoId);
  $('message').textContent = 'Loading YouTube…';

  function identify(target) {
    const actual = parseLink(target.getVideoUrl() || '')?.videoId || link.videoId;
    if (!actual || actual === trackId) return;
    resetTrack();
    trackId = actual;
    preview = shared?.id === actual;
    pending = preview ? shared.chart : loadChart(actual);
    if (pending) $('saved').textContent = 'Press play to load the chart.';
  }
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
        onReady({ target }) {
          if (session !== id) return;
          clearTimeout(timer);
          $('message').textContent = '';
          identify(target);
          $('tools').hidden = false;
        },
        onStateChange({ target, data }) {
          if (session !== id || data !== target.getPlayerState()) return;
          if (data === YT.PlayerState.CUED || data === YT.PlayerState.PLAYING) identify(target);
          if (data === YT.PlayerState.PLAYING) {
            $('tools').hidden = false;
            $('message').textContent = '';
            if (document.hidden) player.pauseVideo();
          }
          clock.paused = data !== YT.PlayerState.PLAYING;
          clock.ended = data === YT.PlayerState.ENDED;
          if (clock.ended) clock.currentTime = songTime();
          if (clock.paused) taps = [];
        },
        onError({ data }) {
          if (session !== id) return;
          clearTimeout(timer);
          resetTrack();
          $('tools').hidden = true;
          showPlayerError(errors[data] || 'YouTube cannot play this item here. Try another link.');
        },
      },
    });
  } catch (err) {
    if (session === id) showPlayerError(err.message);
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && !clock.paused) player.pauseVideo();
});

// YouTube has no seeked event. Distinguish jumps from normal playback,
// including slower/faster playback rates and pauses while buffering.
function updateClock(now) {
  requestAnimationFrame(updateClock);
  if ($('tools').hidden || clock.ended) return;
  const t = player.getCurrentTime();
  if (!Number.isFinite(t)) return;
  clock.currentTime = songTime(t);
  // Loading a saved chart clears the reference input. Defer it until we
  // know whether the recording the user just chose is playable.
  if (pending && !reference && player.getDuration() > 0) {
    const saved = pending;
    pending = null;
    applyChart(saved, false);
  }
  if (chart) highlightSection();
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

function songTime(position = player.getCurrentTime()) {
  // A device delay is measured in wall time, even at a different playback rate.
  return position - (offset + delay * player.getPlaybackRate()) / 1000;
}

function dismissShare() {
  shared = null;
  preview = false;
  $('shared').hidden = true;
  if (location.hash.startsWith('#chart=')) history.replaceState(null, '', location.pathname + location.search);
}

function highlightSection() {
  const index = activeSegment(chart.segments, clock.currentTime);
  if (index === currentSection) return;
  currentSection = index;
  const { bpm } = chart.segments[index];
  $('source').textContent = chart.segments.length === 1 ? `${bpm} BPM` :
    `${bpm} BPM · section ${index + 1} of ${chart.segments.length}`;
  if (document.activeElement !== $('tempo')) $('tempo').value = bpm;
  for (const [i, li] of Array.from($('sections').children).entries()) {
    if (i === index) li.setAttribute('aria-current', 'true');
    else li.removeAttribute('aria-current');
  }
}

function showSections() {
  $('sections').replaceChildren();
  chart.segments.forEach((segment, i) => {
    const li = document.createElement('li');
    const t = Math.max(0, segment.start + offset / 1000);
    li.textContent = `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')} · ${segment.bpm} BPM`;
    if (i) {
      const button = document.createElement('button');
      button.textContent = 'Remove';
      button.onclick = () => applyChart({ offset, segments: chart.segments.filter((_, n) => n !== i) });
      li.append(button);
    }
    $('sections').append(li);
  });
  currentSection = -1;
  highlightSection();
}

function saveChart() {
  const saved = storeChart(trackId, chart);
  if (saved && preview) dismissShare();
  $('save').hidden = saved;
  $('forget').textContent = preview ? 'Discard preview' : 'Forget chart';
  $('saved').textContent = saved ? 'Saved in this browser' : 'Playing in this tab only. Could not save this chart.';
}

function applyChart(next, persist = true) {
  try {
    if (!validChart(next)) throw new Error('Check the tempo, song offset and section times.');
    const duration = player.getDuration();
    if (!duration) throw new Error('Press play first so BeatSync can read the song length.');
    const grid = mapGrid(next.segments, duration);
    if (persist || reference) clearReference();
    pending = null;
    chart = next;
    offset = next.offset;
    $('offset').value = offset;
    clock.currentTime = songTime();
    stage.setTrack(grid, gridChart);
    $('chartActions').hidden = $('changes').hidden = false;
    $('copyLink').hidden = true;
    $('feedback').textContent = '';
    showSections();
    if (persist && !preview) saveChart();
    else {
      $('save').hidden = !preview;
      $('forget').textContent = preview ? 'Discard preview' : 'Forget chart';
      $('saved').textContent = preview ? 'Preview only. Save chart replaces any saved timing for this song.' : 'Restored from this browser';
    }
  } catch (err) { $('feedback').textContent = err.message; }
}

function setGrid(bpm, anchor) {
  const segments = chart ? chart.segments.slice() : [{ start: 0 }];
  const i = chart ? activeSegment(segments, anchor) : 0;
  segments[i] = { start: segments[i].start, bpm, anchor };
  applyChart({ segments, offset });
}

// Measure at press, as in the game and calibration dialog. Waiting for the
// release would bake the length of the button press into the saved beat.
function onBeat(button, handler) {
  let press;
  button.addEventListener('pointerdown', e => {
    if (e.button === 0) press = songTime();
  });
  button.addEventListener('pointercancel', () => { press = undefined; });
  button.addEventListener('keydown', e => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    if (e.repeat) e.preventDefault();
    else press = songTime();
  });
  button.addEventListener('click', () => {
    handler(press ?? songTime());
    press = undefined;
  });
}

onBeat($('align'), time => {
  taps = [];
  applyChart({ segments: realign(chart.segments, time), offset });
});
$('addSection').onsubmit = event => {
  event.preventDefault();
  taps = [];
  const start = songTime();
  const segments = chart.segments.slice();
  if (segments.length >= MAX_SECTIONS) {
    $('feedback').textContent = `You can add up to ${MAX_SECTIONS} sections.`;
    return;
  }
  if (start <= 0 || start >= player.getDuration() || segments.some(s => Math.abs(s.start - start) < 0.1)) {
    $('feedback').textContent = 'Choose a new point in the song, or use Set beat here to edit this section.';
    return;
  }
  segments.push({ start, bpm: $('newBpm').valueAsNumber, anchor: start });
  applyChart({ segments: segments.sort((a, b) => a.start - b.start), offset });
};
$('save').onclick = saveChart;
$('forget').onclick = () => {
  if (!preview && !storeChart(trackId, null)) {
    $('feedback').textContent = 'Browser storage unavailable. Cannot remove saved charts.';
    return;
  }
  const previous = preview && loadChart(trackId);
  dismissShare();
  clearChart();
  if (previous) applyChart(previous, false);
};
$('share').onclick = async () => {
  if (!trackId) {
    $('feedback').textContent = 'Play the video to identify the current song before sharing.';
    return;
  }
  const link = location.origin + location.pathname + chartHash(trackId, chart);
  const original = chart;
  try {
    await navigator.clipboard.writeText(link);
    if (original === chart) $('feedback').textContent = 'Chart link copied.';
  } catch {
    if (original !== chart) return;
    $('copyLink').hidden = false;
    $('copyLink').value = link;
    $('copyLink').select();
    $('feedback').textContent = 'Copy the selected link to share this chart.';
  }
};

onBeat($('tap'), t => {
  if (clock.paused) {
    $('feedback').textContent = 'Press play in YouTube before tapping.';
    return;
  }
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
  setGrid($('tempo').valueAsNumber, songTime());
});
function adjust(change) {
  const next = Math.round(Number($('offset').value) + change);
  taps = [];
  if (Math.abs(next) > 600000) {
    $('offset').value = offset;
    $('feedback').textContent = 'Use a song offset within 10 minutes.';
    return;
  }
  if (chart) applyChart({ ...chart, offset: next });
  else {
    offset = next;
    $('offset').value = offset;
    clock.currentTime = songTime();
    stage.resetGame();
  }
}
$('early').onclick = () => adjust(-20);
$('late').onclick = () => adjust(20);
$('offset').onchange = () => adjust(0);

function setDelay(value) {
  taps = [];
  delay = Math.min(500, Math.max(-500, Math.round(value)));
  $('delay').value = delay;
  $('feedback').textContent = storeDelay(delay) ? 'Device delay saved.' : 'Device delay applies in this tab only.';
  if (player && !$('tools').hidden) {
    clock.currentTime = songTime();
    stage.resetGame();
  }
}
$('delay').onchange = () => setDelay(Number($('delay').value));
bindCalibration($('calibrate'), setDelay, () => player.pauseVideo());

$('reference').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  reference?.abort();
  reference = new AbortController();
  const { signal } = reference;
  const status = message => ($('analysis').textContent = message);
  taps = [];
  let track;
  if (pending) $('saved').textContent = 'Checking your recording. Saved timing is unchanged.';
  status('Decoding your recording…');
  try {
    const bytes = await file.arrayBuffer();
    signal.throwIfAborted();
    const buffer = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes);
    const result = await analyze(buffer, status, {
      signal,
      onBeats(beats) {
        chart = pending = null;
        $('chartActions').hidden = $('changes').hidden = $('copyLink').hidden = true;
        $('saved').textContent = 'Playing a local chart. Saved timing is unchanged.';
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
    if (pending) $('saved').textContent = 'Press play to load the chart.';
    status((track ? 'Mood unavailable. ' : 'File analysis failed. ') + err.message);
  } finally {
    if (reference?.signal === signal) reference = null;
  }
});
