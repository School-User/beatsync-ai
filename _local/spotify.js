const $ = id => document.getElementById(id);
let playbackError;
const status = text => { playbackError = null; $('status').textContent = text; };
let view, poll, latest = 0, busy = false;
const picks = [];
let presenting = false, activeId;
// The DJ page (#deck-A, #deck-B) and the light show page (#deck-S) frame this remote to choose a song.
const decks = 'http://127.0.0.1:18763';
const picking = location.hash.startsWith('#deck-') && window.parent !== window;
let started = false;                     // this frame started Spotify, so a deck may pause it
const tellDecks = message => window.parent.postMessage(message, decks);

function setPresentation(on) {
  presenting = on;
  document.body.classList.toggle('presenting', on);
  $('present').textContent = on ? 'Edit picks' : 'Present';
  $('shortcuts').hidden = !on;
  if (on) {
    status('');
    window.scrollTo(0, 0);
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

const PICKS = 'beatsync:picks';
function savePicks() {
  try { localStorage.setItem(PICKS, JSON.stringify(picks)); } catch {}   // storage can be full or blocked
}
function restorePicks() {
  try {
    const saved = JSON.parse(localStorage.getItem(PICKS));
    picks.splice(0, 6, ...saved.filter(t => /^[A-Za-z0-9]{22}$/.test(t?.id) &&
      typeof t.name === 'string' && typeof t.artist === 'string').slice(0, 6));
  } catch {}
  drawPicks();
}

function drawPicks() {
  $('count').textContent = picks.length + ' / 6';
  $('present').disabled = !picks.length;
  $('picks').replaceChildren();
  picks.forEach((item, index) => {
    const tile = document.createElement('div');
    tile.className = 'pick';
    const play = button('', () => control('play', item.id));
    play.dataset.track = item.id;
    play.setAttribute('aria-pressed', String(item.id === activeId));
    const key = document.createElement('kbd');
    key.textContent = index + 1;
    const name = document.createElement('strong');
    name.textContent = item.name;
    const artist = document.createElement('small');
    artist.textContent = item.artist + (item.explicit ? ' · Explicit' : '');
    play.append(key, name, artist);
    const remove = button('Remove', () => { picks.splice(index, 1); savePicks(); drawPicks(); });
    remove.className = 'setup';
    remove.setAttribute('aria-label', 'Remove ' + item.name);
    const link = document.createElement('a');
    link.href = 'https://open.spotify.com/track/' + encodeURIComponent(item.id);
    link.target = '_blank';
    link.rel = 'noreferrer';
    link.textContent = 'Open in Spotify';
    tile.append(play, link, remove);
    $('picks').append(tile);
  });
}

function pick(item) {
  if (picks.some(t => t.id === item.id)) return status('That song is already in your picks.');
  if (picks.length >= 6) return status('Remove a pick to make room for another song.');
  picks.push({ id: item.id, name: item.name, artist: item.artist, explicit: item.explicit });
  savePicks();
  drawPicks();
  status('Added ' + item.name + ' to slot ' + picks.length + '.');
}

$('present').onclick = () => setPresentation(!presenting);
document.addEventListener('keydown', e => {
  if (!presenting || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === 'Space') {
    e.preventDefault();
    control($('toggle').dataset.action);
  } else if (/^[1-6]$/.test(e.key) && picks[e.key - 1]) {
    e.preventDefault();
    control('play', picks[e.key - 1].id);
  }
});

function disconnected() {
  if (presenting) setPresentation(false);
  picks.length = 0;
  activeId = null;
  drawPicks();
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
  if (item.id) link.href = 'https://open.spotify.com/' + kind + '/' + encodeURIComponent(item.id);
  link.textContent = item.name;
  label.append(link);
  if (kind === 'playlist') {
    entry.append(label);
    if (!picking) entry.append(button('Play', () => control('play', item.id, 'playlist')));
    entry.append(button('Browse', () => browse({ action: 'items', id: item.id }, item.name)));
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
  if (picking) {
    const note = document.createElement('small');
    note.textContent = !item.copy ? 'Not in your Music folder' : item.exact ? 'Ready to use' : 'Your copy is a different length';
    if (item.copy) note.className = 'ready';
    label.append(note);
    const load = item.copy
      ? button('Load', () => tellDecks({ load: item.copy, deck: location.hash.slice(-1), title: [item.name, item.artist].filter(Boolean).join(' · ') }))
      : button('Play in Spotify', async () => {
        tellDecks('pause-decks');
        started = true;
        if (await control('play', item.id)) status('Playing in the Spotify app. BeatSync needs your own copy to use it here.');
      });
    if (item.copy) load.classList.add('primary');
    load.setAttribute('aria-label', load.textContent + ': ' + item.name);
    entry.append(load);
    return entry;
  }
  const add = button('+ Pick', () => pick(item));
  add.className = 'setup';
  add.setAttribute('aria-label', 'Pick ' + item.name);
  entry.append(add);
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
    if (!presenting) status('');
    const kind = args.action === 'playlists' ? 'playlist' : 'track';
    const list = $('resultsList');
    list.append(...items.map(item => row(item, kind)));
    if (!list.children.length && !more) status('No results. Try another search or playlist.');
    $('more').hidden = !more;
  } catch (err) {
    if (!presenting && (view === request || !view)) status(err.message);
  }
}

function scheduleRefresh(ms) {
  clearTimeout(poll);
  if (!picking && !document.hidden && !$('remote').hidden) poll = setTimeout(refresh, ms);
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
  if (picking || busy || document.hidden || $('remote').hidden) return;
  const id = ++latest;
  try {
    const now = await api({ action: 'now' });
    if (latest !== id) return;
    activeId = now.playing ? now.track?.id : null;
    for (const pad of $('picks').querySelectorAll('[data-track]')) {
      pad.setAttribute('aria-pressed', String(pad.dataset.track === activeId));
    }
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
    return true;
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
// Songs in the Music folder. Words typed in the search box narrow the list.
$('mine').onclick = () => browse({ action: 'mine', q: $('query').value.trim() }, 'Songs I can use');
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
    restorePicks();
    refresh();
    $(picking ? 'mine' : 'library').click();
  } else disconnected();
} catch { status('Start the local demo server and reload this page.'); }

$('logout').addEventListener?.('submit', () => { try { localStorage.removeItem(PICKS); } catch {} });

if (picking) {
  document.body.classList.add('picking');
  $('mine').hidden = false;
  // Spotify refuses to sign in inside a frame. Use a tab, then carry on here.
  $('connect').target = '_blank';
  $('connect').addEventListener('submit', () => {
    status('Finish signing in on the new tab, then come back here.');
    const wait = setInterval(async () => {
      const { connected } = await (await fetch('/status')).json().catch(() => ({}));
      if (!connected) return;
      clearInterval(wait);
      location.reload();
    }, 2000);
  });
  window.addEventListener('message', async e => {
    if (e.origin !== decks || e.source !== window.parent || e.data !== 'pause-spotify' || !started) return;
    started = false;
    if (await control('pause')) status('');
  });
}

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
