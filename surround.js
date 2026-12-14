// The Surround button. The local server splits a song from the Music folder into parts and returns a
// 5.1 version, which replaces the stereo one at the same position.
export function bindSurround(button, note, audio, spatial) {
  let song, stereo, url, source, fetching;
  const wanted = () => button.getAttribute('aria-pressed') === 'true';

  function swap(src) {
    const { currentTime, paused } = audio;
    audio.src = src;
    audio.currentTime = currentTime;
    if (!paused) audio.play().catch(() => {});
  }
  function stop() {
    source?.close();
    fetching?.abort();
    source = fetching = null;
  }
  async function start() {
    stop();
    if (!song) return (note.textContent = 'Pick a song with Choose from Spotify to hear it in surround.');
    const id = song, mine = fetching = new AbortController();
    note.textContent = 'Preparing surround…';
    source = new EventSource('surround/' + encodeURIComponent(id));
    source.onerror = () => { stop(); note.textContent = 'The local demo server stopped. Start demo.py again.'; };
    source.onmessage = async ({ data }) => {
      const { say, failed, ready } = JSON.parse(data);
      if (say) return (note.textContent = say);
      source?.close();
      source = null;
      if (!ready) return (note.textContent = failed);
      note.textContent = 'Loading surround…';
      try {
        const res = await fetch(`surround/${encodeURIComponent(id)}.flac`, { signal: mine.signal });
        if (!res.ok) throw new Error();
        const blob = await res.blob();
        if (mine.signal.aborted) return;
        url = URL.createObjectURL(blob);
        stereo = audio.src;
        spatial.set('surround', true);
        swap(url);
        note.textContent = 'Surround on · vocals in front, drums wide, other instruments behind you';
      } catch { if (!mine.signal.aborted) note.textContent = 'Could not load the surround version. Try again.'; }
    };
  }
  function end(restore) {
    stop();
    if (url) {
      if (restore) swap(stereo);
      URL.revokeObjectURL(url);
      url = null;
      spatial.set('surround', false);
    }
    note.textContent = '';
  }
  button.addEventListener('click', () => {
    button.setAttribute('aria-pressed', !wanted());
    if (wanted()) start(); else end(true);
  });
  return {
    clear() { song = null; end(false); },              // another song is loading
    ready(id) { song = id; if (wanted()) start(); },   // id is null for songs outside the Music folder
  };
}
