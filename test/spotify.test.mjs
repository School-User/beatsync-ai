import assert from 'node:assert/strict';
import { parseSpotify, challenge, validClientId } from '../spotify-auth.js';

const id = 'AbCdEfGhIjKlMnOpQrStUv';
assert.deepEqual(parseSpotify(`https://open.spotify.com/track/${id}?si=x`), { uris: [`spotify:track:${id}`] });
assert.deepEqual(parseSpotify(` https://open.spotify.com/intl-de/album/${id} `), { context_uri: `spotify:album:${id}` });
assert.deepEqual(parseSpotify(`spotify:playlist:${id}`), { context_uri: `spotify:playlist:${id}` });
for (const bad of ['', 'text', `http://open.spotify.com/track/${id}`, `https://open.spotify.com.example.org/track/${id}`,
  `https://x@open.spotify.com/track/${id}`, `https://open.spotify.com/artist/${id}`, 'https://open.spotify.com/track/short',
  `https://open.spotify.com/track/${id}/extra`]) assert.equal(parseSpotify(bad), null, bad);
// Example from RFC 7636, appendix B
assert.equal(await challenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
assert.ok(validClientId('0a'.repeat(16)) && !validClientId('xyz'));
console.log('Spotify tests PASS');
