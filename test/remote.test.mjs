// Exercise the local remote with a simulated clock, DOM and Spotify service.
// No account, real playback, or network access required.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../_local/spotify.js', import.meta.url), 'utf8');
const elements = new Map();
function getElementById(id) {
  if (!elements.has(id)) elements.set(id, {
    dataset: {}, children: [], querySelectorAll: () => [], replaceChildren() {}, append() {}, click() {},
  });
  return elements.get(id);
}
let scheduled, failure;
const calls = [];
const response = (status, body) => ({ ok: status === 200, status, json: async () => body });
const env = {
  window: { addEventListener() {} },
  document: { getElementById, addEventListener() {} },
  location: { search: '', hash: '' }, URLSearchParams,
  setTimeout(fn, ms) { scheduled = { fn, ms }; return scheduled; },
  clearTimeout(timer) { if (timer === scheduled) scheduled = null; },
  async fetch(path, opts) {
    if (path === '/status') return response(200, { connected: true });
    assert.equal(path, '/api');
    calls.push(JSON.parse(opts.body).action);
    if (failure) return response(failure, { error: 'Simulated interruption' });
    return response(200, { playing: true, device: 'Test device' });
  },
};
const { control, refresh } = await runInNewContext(
  `(async () => { ${source}\nreturn {control, refresh}; })()`, env);
await new Promise(resolve => setImmediate(resolve));
assert.equal(scheduled.ms, 15000);

failure = 502;
await control('next');
assert.equal(getElementById('status').textContent, 'Simulated interruption');
assert.equal(scheduled.ms, 15000);
await scheduled.fn(); // The first read also fails.
failure = null;
await scheduled.fn();
assert.deepEqual(calls, ['now', 'next', 'now', 'now'], 'Never replay a failed skip');
assert.equal(getElementById('status').textContent, '');
assert.equal(scheduled.ms, 15000);

failure = 429;
await control('pause');
assert.equal(scheduled, null, 'Stop polling during a rate limit');
failure = 401;
await refresh();
assert.equal(getElementById('remote').hidden, true);
assert.equal(scheduled, null, 'Stop polling when signed out');
