import { analyze } from './analyze.js';

// One independent load per player. A new selection supersedes both decoding
// and analysis, even when the browser is still decoding the previous file.
export function bindTrack(input, audio, { reset, ready, status, moods, cancel }) {
  let active, url;
  cancel?.addEventListener('click', () => {
    active?.abort();
    cancel.hidden = true;
    status('');
    if (url) moods(null);
    else input.value = '';
  });

  input.addEventListener('change', () => load(input.files[0]));
  return load;

  async function load(file, { preset, fallback } = {}) {
    if (!file) return;
    active?.abort();
    active = new AbortController();
    const { signal } = active;
    audio.pause();
    if (url) {
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
      url = null;
    }
    reset(file);
    function playChart(beats) {
      audio.src = url = URL.createObjectURL(file);
      ready(beats);
    }
    if (preset) {
      status('');
      if (cancel) cancel.hidden = true;
      playChart(preset);
      return;
    }
    if (cancel) {
      cancel.textContent = 'Cancel';
      cancel.hidden = false;
    }
    status('Decoding audio...');
    try {
      const bytes = await file.arrayBuffer();
      signal.throwIfAborted();
      const buffer = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes);
      const result = await analyze(buffer, status, {
        signal, mood: !!moods,
        onBeats(beats) {
          playChart(beats);
          if (cancel) cancel.textContent = 'Skip mood analysis';
        },
      });
      if (!signal.aborted) moods?.(result.moods);
    } catch (err) {
      if (signal.aborted) return;
      if (url && moods) {
        moods(null);
        status(`Mood unavailable: ${err.message || err}. You can still play the song.`);
      } else if (fallback) {
        playChart(fallback);
        status('Analysis unavailable. You can still play the built-in chart.');
      } else {
        input.value = '';
        status(`Could not load that file: ${err.message || err}`);
      }
    } finally {
      if (!signal.aborted && cancel) cancel.hidden = true;
    }
  }
}
