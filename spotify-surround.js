// Live surround for the Spotifast app. The local server does the sound work while this is on.
export function bindSpotifySurround(button, note) {
  let source, timer, right = 0, sent = 0;
  const send = () => {
    timer = null;
    if (!source || Math.abs(right - sent) < 0.03) return;      // under two degrees is not worth it
    sent = right;
    fetch('spotify-surround/turn/' + right.toFixed(3)).catch(() => {});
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
    sent = 0;
    source = new EventSource('spotify-surround');
    source.onerror = () => stop('The local demo server stopped. Start demo.py again.');
    source.onmessage = ({ data }) => {
      const { say, failed } = JSON.parse(data);
      if (failed) return stop(failed);
      note.textContent = say;
      if (!timer) send();
    };
  });
  return { turn(to) { right = to; if (source) timer ??= setTimeout(send, 80); } };
}
