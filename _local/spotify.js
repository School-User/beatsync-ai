const $ = id => document.getElementById(id);
let playbackError;
const status = text => { playbackError = null; $('status').textContent = text; };
let view, poll, latest = 0, busy = false;

function disconnected() {
  clearTimeout(poll);
  latest++;
  view = null;
  $('remote').hidden = $('logout').hidden = true;
  $('welcome').hidden = false;
  $('link').value = $('query').value = '';
  $('title').textContent = $('device').textContent = '';
  $('resultsList').replaceChildren();
  $('now').replaceChildren();
}

async function api(args) {
  const response = await fetch('/api', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args),
  });
  const data = await response.json();
  if (response.status === 401) disconnected();
  if (!response.ok) {
    const error = new Error(data.error || 'Could not reach Spotify.');
    error.status = response.status;
    throw error;
  }
  return data;
}

function button(label, fn) {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = fn;
  return b;
}

// The API supplies text, never HTML or arbitrary navigation targets.
function row(item, kind, current = false) {
  const entry = document.createElement('div');
  entry.className = 'item';
  const label = document.createElement('div');
  const link = document.createElement('a');
  link.target = '_blank';
  link.rel = 'noreferrer';
  link.href = 'https://open.spotify.com/' + kind + '/' + encodeURIComponent(item.id);
  link.textContent = item.name;
  label.append(link);
  if (kind === 'playlist') {
    entry.append(label, button('Play', () => control('play', item.id, 'playlist')), button('Browse', () => browse({ action: 'items', id: item.id }, item.name)));
    return entry;
  }
  if (item.art?.startsWith('https://i.scdn.co/')) {
    const art = document.createElement('img');
    art.src = item.art;
    art.alt = '';
    art.loading = 'lazy';
    const cover = link.cloneNode(false);
    cover.setAttribute('aria-label', 'Open track on Spotify');
    cover.append(art);
    entry.append(cover);
  }
  const artist = document.createElement('small');
  artist.textContent = item.artist + (item.explicit ? ' · Explicit' : '');
  label.append(artist);
  entry.append(label);
  if (!current) entry.append(button('Play', () => control('play', item.id)));
  return entry;
}

async function browse(args, title, offset = 0) {
  const request = view = { args, title, offset };
  status('Loading…');
  $('more').hidden = true;
  if (!offset) {
    $('resultsList').replaceChildren();
    $('title').textContent = title;
  }
  try {
    const { items, more } = await api({ ...args, offset });
    if (view !== request) return;
    status('');
    const kind = args.action === 'playlists' ? 'playlist' : 'track';
    const list = $('resultsList');
    list.append(...items.map(item => row(item, kind)));
    if (!list.children.length && !more) status('No results. Try another search or playlist.');
    $('more').hidden = !more;
  } catch (err) {
    if (view === request || !view) status(err.message);
  }
}

function scheduleRefresh(ms) {
  clearTimeout(poll);
  if (!document.hidden && !$('remote').hidden) poll = setTimeout(refresh, ms);
}

function failedPlayback(err) {
  status(err.message);
  playbackError = err;
  // Refresh state only. Repeating a transport command could skip a track
  // twice. Leave rate limits to the user and never poll after sign-out.
  if (err.status !== 429) scheduleRefresh(15000);
}

async function refresh() {
  clearTimeout(poll);
  if (busy || document.hidden || $('remote').hidden) return;
  const id = ++latest;
  try {
    const now = await api({ action: 'now' });
    if (latest !== id) return;
    $('device').textContent = now.device || 'No active device';
    $('now').replaceChildren(now.track ? row(now.track, 'track', true) :
      'Open Spotify on your device, start a song, then select Refresh.');
    $('toggle').dataset.action = now.playing ? 'pause' : 'play';
    $('toggle').textContent = now.playing ? 'Pause' : 'Resume';
    if (playbackError) status('');
    scheduleRefresh(15000);
  } catch (err) { if (latest === id || $('remote').hidden) failedPlayback(err); }
}

async function control(action, id, kind) {
  if (busy) return;
  busy = true;
  latest++; // A read started before this command is stale.
  status('');
  clearTimeout(poll);
  try {
    await api({ action, id, kind });
    scheduleRefresh(800);
  } catch (err) { failedPlayback(err); }
  finally { busy = false; }
}

$('byLink').onsubmit = e => {
  e.preventDefault();
  const text = $('link').value.trim();
  const match = text.match(/^spotify:(track|album|playlist):([A-Za-z0-9]{22})$/) ||
    text.match(/^https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist)\/([A-Za-z0-9]{22})\/?(?:[?#].*)?$/);
  if (match) control('play', match[2], match[1]);
  else status('Paste a Spotify track, playlist or album link.');
};
$('search').onsubmit = e => {
  e.preventDefault();
  const q = $('query').value.trim();
  if (q) browse({ action: 'search', q }, 'Search results');
};
$('more').onclick = () => browse(view.args, view.title, view.offset + (view.args.action === 'search' ? 10 : 20));
$('library').onclick = () => browse({ action: 'playlists' }, 'My playlists');
$('transport').onclick = e => { if (e.target.dataset.action) control(e.target.dataset.action); };
$('refresh').onclick = refresh;
document.addEventListener('visibilitychange', refresh);
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

const errors = {
  state: 'Sign-in expired or started in another browser. Connect again.',
  denied: 'Spotify access was declined. No account was connected.',
  token: 'Spotify could not finish sign-in. Check your connection and try again.',
};
try {
  const { connected } = await (await fetch('/status')).json();
  const error = new URLSearchParams(location.search).get('error');
  if (error) history.replaceState(null, '', '/');
  status(errors[error] || '');
  if (connected) {
    $('remote').hidden = $('logout').hidden = false;
    refresh();
    $('library').click();
  } else disconnected();
} catch { status('Start the local demo server and reload this page.'); }

// This window controls Spotify exclusively. Only a return signal crosses
// origins, even when there is a playlist open in the remote.
if (location.hash === '#dj' && window.opener) {
  const back = $('return');
  $('home').hidden = true;
  back.hidden = false;
  back.onclick = async () => {
    if (busy || back.disabled) return;
    back.disabled = true;
    try {
      if (!$('remote').hidden) {
        busy = true;
        latest++;
        clearTimeout(poll);
        const now = await api({ action: 'now' });
        if (now.playing) await api({ action: 'pause' });
      }
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage('return-to-decks', 'http://127.0.0.1:18763');
        window.opener.focus();
        window.close();
      } else location.assign('http://127.0.0.1:18763/dj.html');
    } catch (err) { failedPlayback(err); }
    finally { busy = false; back.disabled = false; }
  };
}
