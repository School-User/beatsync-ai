import { HOME, moved } from './spatial.js';

// Live surround for the Spotifast app. The local server does the sound work while this is on.
// onPlay runs when Spotifast starts playing.
export function bindSpotifySurround(button, note, onPlay) {
  let playing, source, timer, right = 0, at = HOME, sent = { right: 0, at: HOME };
  const send = () => {
    timer = null;
    if (!source || Math.abs(right - sent.right) < 0.03 && !moved(sent.at, at)) return;      // under two degrees is not worth it
    sent = { right, at };
    fetch('spotify-surround/aim/' + [right, at.x, at.toward, at.fit].map(v => v.toFixed(3)).join('/')).catch(() => {});
  };
  function stop(text) {
    source?.close();
    source = null;
    button.setAttribute('aria-pressed', false);
    note.textContent = text;
  }
  button.addEventListener('click', () => {
    if (source) return stop('');
    button.setAttribute('aria-pressed', true);
    note.textContent = 'Starting Spotify surround…';
    sent = { right: 0, at: HOME };
    playing = false;
    source = new EventSource('spotify-surround');
    source.onerror = () => stop('The local demo server stopped. Start demo.py again.');
    source.onmessage = ({ data }) => {
      const { say, failed, playing: now = false } = JSON.parse(data);
      if (failed) return stop(failed);
      if (now && !playing) onPlay();
      playing = now;
      note.textContent = say;
      if (!timer) send();
    };
  });
  return { turn(to, where = HOME) { right = to; at = where; if (source) timer ??= setTimeout(send, 80); } };
}
