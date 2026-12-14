"""Offline tests of the loopback integration. No Spotify account or credentials."""
import base64
import hashlib
import http.client
import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit, parse_qs

import demo


class EnvFile(unittest.TestCase):
    def test_client_id(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(demo, 'ENV', Path(folder) / '.env'):
            good = 'ab' * 16
            for text in [f'SPOTIFY_CLIENT_ID={good}\n', f'# note\nOTHER=1\nSPOTIFY_CLIENT_ID="{good}"']:
                demo.ENV.write_text(text)
                self.assertEqual(demo.client_id(), good)
            for text in ['', 'SPOTIFY_CLIENT_ID=\n', f'SPOTIFY_CLIENT_ID={good}ab', f'#SPOTIFY_CLIENT_ID={good}']:
                demo.ENV.write_text(text)
                self.assertRaises(demo.Problem, demo.client_id)
            demo.ENV.unlink()
            self.assertRaises(demo.Problem, demo.client_id)


class PrivateRemote(unittest.TestCase):
    def setUp(self):
        self.client = 'ab' * 16
        self.id = 'a' * 22
        self.cookies = ''
        self.track = {'type': 'track', 'id': self.id, 'name': 'Test song', 'artists': [{'name': 'Artist'}]}
        self.requests = []
        demo.sessions.clear()
        self.addCleanup(demo.sessions.clear)
        for key, value in [('client_id', lambda: self.client), ('spotify', self.service)]:
            mock = patch.object(demo, key, value)
            mock.start()
            self.addCleanup(mock.stop)
        self.server = demo.ThreadingHTTPServer((demo.HOST, 0), demo.Handler)
        self.server.origin = f'http://{demo.HOST}:{self.server.server_port}'
        remote = patch.object(demo, 'REMOTE', self.server.origin)
        remote.start()
        self.addCleanup(remote.stop)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': .01}, daemon=True).start()

    def service(self, host, path, method, token=None, body=None):
        self.requests.append((host, path, method, body))
        if host == demo.ACCOUNTS:
            return dict(access_token='private-access', refresh_token='private-refresh', expires_in=3600)
        self.assertEqual(host, 'api.spotify.com')
        self.assertEqual(token, 'private-access')
        if path.startswith('/v1/me/playlists'):
            return {'items': [{'name': 'Test playlist', 'id': self.id}], 'next': None}
        if path.startswith('/v1/playlists/'):
            return {'items': [None, {'item': self.track}, {'track': self.track}], 'next': None}
        if path.startswith('/v1/search?'):
            return {'tracks': {'items': [self.track], 'next': None}}
        if path == '/v1/me/player':
            return dict(item=self.track, device={'name': 'Computer'}, is_playing=True)
        return {}

    def request(self, path, data=None, origin=None, host=None):
        conn = http.client.HTTPConnection(*self.server.server_address, timeout=3)
        headers = {'Origin': origin or self.server.origin, 'Cookie': self.cookies, 'Content-Type': 'application/json'}
        if host:
            headers['Host'] = host
        conn.request('GET' if data is None else 'POST', path,
                     None if data is None else json.dumps(data), headers)
        r = conn.getresponse()
        if r.getheader('Set-Cookie'):
            self.cookies = r.getheader('Set-Cookie').split(';')[0]
        payload = r.read()
        conn.close()
        for private in [self.client, 'private-access', 'private-refresh']:
            self.assertNotIn(private.encode(), payload)
        return r.status, r.getheader('Location'), payload

    def connect(self):
        code, url, _ = self.request('/connect', {})
        self.assertEqual(code, 303)
        self.assertEqual(urlsplit(url).hostname, 'accounts.spotify.com')
        params = parse_qs(urlsplit(url).query)
        self.assertEqual(params['code_challenge_method'], ['S256'])
        path = '/login?code=sample&state=' + params['state'][0]
        old = self.cookies
        self.assertEqual(self.request(path)[:2], (303, '/'))
        self.assertNotEqual(self.cookies, old)
        verifier = self.requests[-1][3]['code_verifier']
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
        self.assertEqual(params['code_challenge'], [challenge])
        self.assertEqual(self.request(path)[1], '/?error=state')

    def test_boundary(self):
        for path in ['/', '/spotify.js', '/spotify.css', '/status']:
            self.assertEqual(self.request(path)[0], 200)
        for path in ['/../.config/spotifast/settings.json', '/.git/config', '/demo.py', '/PROJECT_LOG.md', '/.env', '/%2eenv']:
            self.assertEqual(self.request(path)[0], 404)
            with patch.object(demo, 'SITE', self.server.origin), patch.object(demo, 'REMOTE', 'http://other'):
                self.assertEqual(self.request(path)[0], 404)
        self.assertEqual(self.request('/', host='other.test')[0], 403)
        self.assertEqual(self.request('/connect', {}, origin='https://other.test')[0], 403)
        self.assertEqual(self.request('/login?code=test&state=invalid')[1], '/?error=state')
        self.assertEqual(self.request('/api', {'action': 'now'})[0], 401)
        self.assertFalse(self.requests)

    def test_local_copies(self):
        with tempfile.NamedTemporaryFile(suffix='.mp3') as f:
            f.write(b'sound')
            f.flush()
            song = dict(path=Path(f.name), seconds=100, names=[(' artist ', 'test song')])
            with patch.dict(demo.library.songs, {'copy-id': song}, clear=True):
                self.connect()
                self.track['duration_ms'] = 101000
                _, _, body = self.request('/api', {'action': 'search', 'q': 'demo'})
                item = json.loads(body)['items'][0]
                self.assertEqual((item['copy'], item['exact']), ('copy-id', True))
                self.assertNotIn(f.name.encode(), body)
                self.assertEqual(self.request('/library/copy-id')[0], 404)      # files are on the site only
                with patch.object(demo, 'SITE', self.server.origin), patch.object(demo, 'REMOTE', 'http://other'):
                    self.assertEqual(self.request('/library/copy-id')[::2], (200, b'sound'))
                    for bad in ['/library/', '/library/nope', '/library/../demo.py', '/library/' + f.name]:
                        self.assertEqual(self.request(bad)[0], 404)

    def test_refused_playback_uses_the_local_app(self):
        self.connect()
        play = {'action': 'play', 'id': self.id}
        for code, works, expected in [(403, True, 200), (403, False, 403), (404, True, 200), (429, True, 429)]:
            with patch.object(demo, 'spotify', side_effect=demo.Problem(code, 'refused')), \
                    patch.object(demo, 'spotifast', return_value=works) as app:
                self.assertEqual(self.request('/api', play)[0], expected)
                if code != 429:
                    app.assert_called_once_with('play', 'spotify:track:' + self.id)

    def test_surround(self):
        with tempfile.TemporaryDirectory() as folder:
            song, made = Path(folder, 'song.mp3'), Path(folder, 'made.flac')
            song.write_bytes(b'sound')
            with patch.dict(demo.library.songs, {'copy-id': dict(path=song)}, clear=True), \
                    patch.object(demo, 'SITE', self.server.origin), patch.object(demo, 'REMOTE', 'http://other'), \
                    patch.object(demo.surround, 'output', return_value=made), \
                    patch.object(demo.surround, 'PYTHON', Path(folder, 'missing')):
                self.assertIn(b'not set up', self.request('/surround/copy-id')[2])
                self.assertEqual(self.request('/surround/copy-id.flac')[0], 404)
                made.write_bytes(b'six channels')
                self.assertIn(b'ready', self.request('/surround/copy-id')[2])
                self.assertEqual(self.request('/surround/copy-id.flac')[::2], (200, b'six channels'))
                self.assertEqual(self.request('/surround/other')[0], 404)

    def test_spotify_surround(self):
        def events():
            yield {'say': 'on'}
        with patch.object(demo, 'SITE', self.server.origin), patch.object(demo, 'REMOTE', 'http://other'), \
                patch.object(demo.spotify_surround, 'stream', events), patch.object(demo.spotify_surround, 'aim') as aim:
            self.assertIn(b'"on"', self.request('/spotify-surround')[2])
            self.assertEqual(self.request('/spotify-surround/aim/-0.500/0.100/0.000/1.050')[0], 200)
            aim.assert_called_once_with(-0.5, 0.1, 0.0, 1.05)
            with patch.object(demo, 'spotifast', return_value=True) as app:
                self.assertEqual(self.request('/spotify-surround/pause')[0], 200)
                app.assert_called_once_with('pause')
            self.assertEqual(self.request('/spotify-surround/aim/nan/0.100/0.000/1.050')[0], 404)
            for script in demo.ROOT.glob('*.js'):
                self.assertEqual(self.request('/' + script.name)[0], 200, script.name)

    def test_controls_and_disconnect(self):
        self.connect()
        for action in ['now', 'playlists', 'search', 'items', 'play', 'pause', 'previous', 'next']:
            status, _, body = self.request('/api', {'action': action, 'q': 'demo', 'id': self.id})
            self.assertEqual(status, 200)
            if action == 'items':
                self.assertEqual(len(json.loads(body)['items']), 2)
            if action == 'play':
                self.assertEqual(self.requests[-1][3], {'uris': ['spotify:track:' + self.id]})
        self.request('/api', {'action': 'play', 'kind': 'album', 'id': self.id})
        self.assertEqual(self.requests[-1][3], {'context_uri': 'spotify:album:' + self.id})
        self.assertEqual(self.request('/api', {'action': 'items', 'id': '../bad'})[0], 400)
        self.assertEqual(self.request('/api', {'action': 'other'})[0], 400)
        self.assertEqual(self.request('/api', {'action': 'play'}, origin=demo.SITE)[0], 403)
        next(iter(demo.sessions.values()))['expires'] = time.monotonic() - 1
        self.request('/api', {'action': 'now'})
        self.assertEqual(self.requests[-2][3]['grant_type'], 'refresh_token')
        self.request('/disconnect', {})
        self.assertFalse(demo.sessions)
        self.assertEqual(self.request('/api', {'action': 'play'})[0], 401)


if __name__ == '__main__':
    unittest.main()
