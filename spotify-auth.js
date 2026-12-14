// Spotify sign-in with PKCE, which needs no client secret. The user types the client ID
// in the page and it stays in this browser. Never put one in this repo.
const ID_KEY = 'beatsync:spotify-client', TOKEN_KEY = 'beatsync:spotify-token', LOGIN_KEY = 'beatsync:spotify-login';
const SCOPES = 'streaming user-read-email user-read-private user-modify-playback-state';
const ACCOUNTS = 'https://accounts.spotify.com/';

export function parseSpotify(value) {
  const text = value.trim();
  let m = text.match(/^spotify:(track|album|playlist):([A-Za-z0-9]{22})$/);
  if (!m) {
    let url;
    try { url = new URL(text); } catch { return null; }
    if (url.protocol !== 'https:' || url.host !== 'open.spotify.com' || url.username || url.password) return null;
    m = url.pathname.match(/^\/(?:intl-[a-z-]+\/)?(track|album|playlist)\/([A-Za-z0-9]{22})\/?$/i);
  }
  if (!m) return null;
  const uri = `spotify:${m[1].toLowerCase()}:${m[2]}`;
  return m[1].toLowerCase() === 'track' ? { uris: [uri] } : { context_uri: uri };
}

const base64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(48)));
export const challenge = async verifier =>
  base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));

export const redirectUri = () => location.origin + location.pathname;
export const validClientId = id => /^[0-9a-f]{32}$/i.test(id);
export const savedClientId = () => localStorage.getItem(ID_KEY) || '';
export const signedIn = () => !!sessionStorage.getItem(TOKEN_KEY);

export async function signIn(clientId) {
  localStorage.setItem(ID_KEY, clientId);
  const verifier = random(), state = random();
  sessionStorage.setItem(LOGIN_KEY, JSON.stringify({ verifier, state }));
  location.assign(ACCOUNTS + 'authorize?' + new URLSearchParams({
    client_id: clientId, response_type: 'code', redirect_uri: redirectUri(), scope: SCOPES,
    state, code_challenge_method: 'S256', code_challenge: await challenge(verifier),
  }));
}

export function signOut() {
  sessionStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(LOGIN_KEY);
  localStorage.removeItem(ID_KEY);
}

async function requestToken(fields) {
  const res = await fetch(ACCOUNTS + 'api/token', {
    method: 'POST', body: new URLSearchParams({ client_id: savedClientId(), ...fields }),
  });
  if (!res.ok) {
    if (res.status < 500) sessionStorage.removeItem(TOKEN_KEY);
    throw new Error('Spotify sign-in failed. Connect again.');
  }
  const data = await res.json();
  sessionStorage.setItem(TOKEN_KEY, JSON.stringify({
    access: data.access_token,
    refresh: data.refresh_token || fields.refresh_token,   // Spotify may keep the old one
    expires: Date.now() + data.expires_in * 1000,
  }));
  return data.access_token;
}

// Finish a sign-in if Spotify just sent the user back here.
export async function completeSignIn() {
  const query = new URLSearchParams(location.search);
  if (!query.has('code') && !query.has('error')) return;
  const login = JSON.parse(sessionStorage.getItem(LOGIN_KEY) || 'null');
  sessionStorage.removeItem(LOGIN_KEY);
  history.replaceState(null, '', location.pathname);       // keep the code out of history
  if (!login || query.get('state') !== login.state) throw new Error('Spotify sign-in could not be verified. Connect again.');
  if (query.has('error')) throw new Error('Spotify sign-in was cancelled.');
  await requestToken({ grant_type: 'authorization_code', code: query.get('code'),
    redirect_uri: redirectUri(), code_verifier: login.verifier });
}

let refreshing;
export async function accessToken() {
  const token = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
  if (!token) throw new Error('Connect to Spotify first.');
  if (token.expires - Date.now() > 60000) return token.access;
  // Refresh tokens work once, so callers share one request.
  refreshing ||= requestToken({ grant_type: 'refresh_token', refresh_token: token.refresh }).finally(() => { refreshing = null; });
  return refreshing;
}
