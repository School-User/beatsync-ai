"""Private BeatSync demo. Run with python3 demo.py, stop with Ctrl+C."""
import base64
import hashlib
import http.client
import json
import mimetypes
import re
import secrets
import shutil
import subprocess
import threading
import time
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

import head
import library
import spotify_surround
import surround

ROOT = Path(__file__).resolve().parent
SETTINGS = Path.home() / '.config/spotifast/settings.json'
HOST = '127.0.0.1'
SITE = f'http://{HOST}:18763'
REMOTE = f'http://{HOST}:18764'
CALLBACK = REMOTE + '/login'
ACCOUNTS = 'accounts.spotify.com'
SCOPES = 'playlist-read-private playlist-read-collaborative user-read-playback-state user-modify-playback-state'
COOKIE = 'beatsync_session'
sessions = {}
lock = threading.Lock()


class Problem(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def client_id():
    try:
        value = json.loads(SETTINGS.read_text())['web_client_id'].strip()
        if re.fullmatch('[a-fA-F0-9]{32}', value):
            return value
    except (OSError, ValueError, KeyError, AttributeError, TypeError):
        pass
    raise Problem(503, 'Set a Web API client ID in Spotifast settings, then try again.')


def spotify(host, path, method='GET', token=None, body=None):
    # Fixed hosts only. Never follow redirects with credentials or echo API errors.
    conn = http.client.HTTPSConnection(host, timeout=12)
    headers = {'Accept': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    if body is not None:
        if host == ACCOUNTS:
            headers['Content-Type'] = 'application/x-www-form-urlencoded'
            body = urlencode(body).encode()
        else:
            headers['Content-Type'] = 'application/json'
            body = json.dumps(body).encode()
    try:
        conn.request(method, path, body, headers)
        response = conn.getresponse()
        code = response.status
        if code == 429:
            seconds = response.getheader('Retry-After', '')
            wait = f'in {seconds} seconds' if seconds.isdigit() else 'later'
            raise Problem(429, f'Spotify rate limit reached. Try again {wait}.')
        if code == 401 or (host == ACCOUNTS and code == 400):
            raise Problem(401, 'Sign in again to renew Spotify access.')
        if code == 403:
            try:
                error = json.loads(response.read())['error']
                reason, detail = str(error.get('reason')), str(error.get('message'))
            except (ValueError, KeyError, AttributeError, TypeError):
                reason = detail = ''
            print(f'Spotify refused {method}: {detail[:80]!r} ({reason[:40]})', flush=True)
            if reason == 'PREMIUM_REQUIRED':
                raise Problem(code, 'Spotify says this account needs Premium for playback controls.')
            if 'restrict' in detail.lower():
                raise Problem(code, 'Spotify does not let other apps control the device that is active now. '
                                    'Start the song in your Spotify app instead.')
            raise Problem(code, 'Spotify denied this action. Check app access, Premium and device permissions.')
        if code == 404:
            message = ('Open Spotify and play a song on the device first.' if '/me/player' in path
                       else 'Spotify does not offer this playlist here. Try a playlist you own.')
            raise Problem(code, message)
        if not 200 <= code < 300:
            raise Problem(502, 'Spotify could not complete this request. Try again.')
        return json.loads(response.read() or b'{}')
    except (OSError, http.client.HTTPException, ValueError):
        raise Problem(502, 'Could not reach Spotify. Check your connection.') from None
    finally:
        conn.close()


def spotifast(action, uri=None):
    """Control the Spotifast app on this laptop directly. False if it is not running or refuses."""
    call = ['OpenUri', 's', uri] if uri else [action.capitalize()]
    try:
        return subprocess.run(['busctl', '--user', '--auto-start=no', 'call', 'org.mpris.MediaPlayer2.spotifast',
                               '/org/mpris/MediaPlayer2', 'org.mpris.MediaPlayer2.Player', *call],
                              capture_output=True, timeout=5).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def authorize():
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
    state = secrets.token_urlsafe(32)
    query = urlencode(dict(client_id=client_id(), response_type='code', redirect_uri=CALLBACK,
                           state=state, code_challenge_method='S256', code_challenge=challenge, scope=SCOPES))
    return dict(state=state, verifier=verifier), f'https://{ACCOUNTS}/authorize?{query}'


def exchange(session, **fields):
    result = spotify(ACCOUNTS, '/api/token', 'POST', body=dict(client_id=client_id(), **fields))
    if not result.get('access_token'):
        raise Problem(401, 'Spotify sign-in failed. Please reconnect.')
    session['access'] = result['access_token']
    session['refresh'] = result.get('refresh_token') or session.get('refresh')
    session['expires'] = time.monotonic() + result.get('expires_in', 3600) - 30


def track(item):
    if not item or item.get('type') != 'track' or item.get('is_local') or not item.get('id'):
        return None
    images = item.get('album', {}).get('images') or []
    artists = [a['name'] for a in item['artists']]
    copy, exact = library.match(item['name'], artists, item.get('duration_ms', 0) / 1000) or (None, False)
    return dict(id=item['id'], name=item['name'], explicit=item.get('explicit', False),
                artist=', '.join(artists), art=images[0]['url'] if images else '', copy=copy, exact=exact)


def command(session, args):
    action = args.get('action')
    if action == 'mine':                    # needs no Spotify access
        query, at = args.get('q', ''), args.get('offset', 0)
        if not isinstance(query, str) or len(query) > 120 or type(at) is not int or at < 0:
            raise Problem(400, 'Invalid search.')
        rows = library.listing(query)
        return dict(items=rows[at:at + 20], more=len(rows) > at + 20)
    if not session or 'access' not in session:
        raise Problem(401, 'Connect Spotify first.')
    if session['expires'] <= time.monotonic():
        if not session['refresh']:
            raise Problem(401, 'Reconnect to Spotify.')
        exchange(session, grant_type='refresh_token', refresh_token=session['refresh'])

    def api(path, method='GET', body=None):
        return spotify('api.spotify.com', '/v1/' + path, method, session['access'], body)

    if action == 'now':
        result = api('me/player')
        return dict(track=track(result.get('item')), playing=result.get('is_playing', False),
                    device=(result.get('device') or {}).get('name'))
    key = args.get('id')
    if key is not None and (not isinstance(key, str) or not re.fullmatch(r'[A-Za-z0-9]{22}', key)):
        raise Problem(400, 'Invalid Spotify item.')
    if action in ('play', 'pause', 'previous', 'next'):
        body = uri = None
        if action == 'play' and key:
            kind = args.get('kind', 'track')
            if kind not in ('track', 'album', 'playlist'):
                raise Problem(400, 'Choose a track, album or playlist.')
            uri = f'spotify:{kind}:{key}'
            body = {'uris': [uri]} if kind == 'track' else {'context_uri': uri}
        try:
            api('me/player/' + action, 'PUT' if action in ('play', 'pause') else 'POST', body)
        except Problem as err:              # refused, or no active device: try the app on this laptop
            if err.code not in (403, 404) or not spotifast(action, uri):
                raise
        return {'ok': True}

    offset = args.get('offset', 0)
    if type(offset) is not int or not 0 <= offset <= 100000:
        raise Problem(400, 'Invalid page.')
    if action == 'playlists':
        data = api(f'me/playlists?limit=20&offset={offset}')
        rows = [dict(id=p['id'], name=p['name']) for p in data['items'] if p and p.get('id')]
    elif action == 'items' and key:
        data = api(f'playlists/{key}/items?limit=20&offset={offset}')
        rows = [track(p.get('item') or p.get('track')) for p in data['items'] if p]
    elif action == 'search' and isinstance(args.get('q'), str) and 0 < len(args['q'].strip()) <= 120:
        data = api('search?' + urlencode(dict(type='track', q=args['q'].strip(), limit=10, offset=offset)))['tracks']
        rows = [track(t) for t in data['items']]
    else:
        raise Problem(400, 'Choose a playlist or enter a song name.')
    return dict(items=[t for t in rows if t], more=bool(data.get('next')))


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Callback paths include short-lived authorization codes.

    def reply(self, data=b'', code=200, mime='application/json', location=None, cookie=None):
        if isinstance(data, dict):
            data = json.dumps(data).encode()
        self.send_response(code)
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('X-Content-Type-Options', 'nosniff')
        if self.server.origin != REMOTE:
            self.send_header('X-Frame-Options', 'SAMEORIGIN')
        else:    # only the DJ page may show the remote, as its song picker
            self.send_header('Referrer-Policy', 'no-referrer' if self.path.startswith('/login') else 'same-origin')
            self.send_header('Content-Security-Policy', "default-src 'self'; img-src 'self' https://i.scdn.co; "
                             f"base-uri 'none'; frame-ancestors {SITE}; object-src 'none'")
        if cookie is not None:
            ttl = 7200 if cookie else 0
            self.send_header('Set-Cookie', f'{COOKIE}={cookie}; Path=/; Max-Age={ttl}; SameSite=Lax; HttpOnly')
        if location:
            self.send_header('Location', location)
        self.end_headers()
        self.wfile.write(data)

    def events(self, items):
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        try:
            for item in items:             # a closed page makes the next write fail
                self.wfile.write(f'data: {json.dumps(item)}\n\n'.encode())
        except OSError:
            pass
        finally:
            items.close()
            self.close_connection = True

    def send_flac(self, path):
        try:
            file = path.open('rb')
        except OSError:
            raise Problem(404, 'This song has no surround version yet.') from None
        with file:
            self.send_response(200)
            self.send_header('Content-Type', 'audio/flac')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(path.stat().st_size))
            self.end_headers()
            try:
                shutil.copyfileobj(file, self.wfile)
            except OSError:
                pass                        # the page closed or chose another song

    def serve_site(self, path):
        if path == '/head':
            return self.events(head.stream())
        if path == '/spotify-surround' or path.startswith('/spotify-surround/'):
            # These change the sound output, so other websites may not trigger them.
            if self.headers.get('Sec-Fetch-Site', 'same-origin') != 'same-origin':
                raise Problem(403, 'Use the BeatSync page.')
            if path == '/spotify-surround':
                return self.events(spotify_surround.stream())
            if path == '/spotify-surround/pause':        # a song on the page starts, and two at once sound like an echo
                return self.reply({'ok': spotifast('pause')})
            if not re.fullmatch(r'/spotify-surround/aim(/-?\d\.\d{3}){4}', path):
                raise Problem(404, 'Unknown file.')
            spotify_surround.aim(*map(float, path.split('/')[3:]))
            return self.reply({'ok': True})
        if path.startswith('/surround/'):
            song = library.songs.get(path[10:].removesuffix('.flac'))
            if not song or not song['path'].is_file():
                raise Problem(404, 'Song not found.')
            if not path.endswith('.flac'):
                return self.events(surround.prepare(song['path']))
            return self.send_flac(surround.output(song['path']))
        name = path[1:] or 'index.html'
        if name == 'spotify.html':
            return self.reply(code=303, location=REMOTE + '/')
        if name.startswith('library/'):
            song = library.songs.get(name[8:])
            if not song or not song['path'].is_file():
                raise Problem(404, 'Song not found.')
            return self.reply(song['path'].read_bytes(), mime=mimetypes.guess_type(song['path'].name)[0] or 'audio/ogg')
        # No directory listings, dotfiles, local settings, source logs or private endpoints.
        if not re.fullmatch(r'[a-z-]+\.(js|html|css)|models/[a-z_]+/[\w.-]+|models/LICENSE.txt|test/[\w.-]+\.(wav|html)', name):
            raise Problem(404, 'Unknown file.')
        file = (ROOT / name).resolve()
        if not file.is_relative_to(ROOT) or not file.is_file():
            raise Problem(404, 'Unknown file.')
        data = file.read_bytes()
        if name in ('index.html', 'live.html', 'dj.html', 'youtube.html'):
            data = data.replace(b' <a href="spotify.html">Spotify</a>', b'')
            data = data.replace(b'</nav>', f' <a href="{REMOTE}/" rel="noreferrer">Spotify</a></nav>'.encode())
        self.reply(data, mime=mimetypes.guess_type(name)[0] or 'application/octet-stream')

    def account(self, path, query):
        cookies = SimpleCookie()
        cookies.load(self.headers.get('Cookie', ''))
        sid = cookies[COOKIE].value if COOKIE in cookies else ''
        with lock:
            now = time.monotonic()
            for k in list(sessions):
                if sessions[k]['until'] < now:
                    del sessions[k]
            session = sessions.get(sid)
            if path == '/connect':
                pending, url = authorize()
                sessions.pop(sid, None)
                new_id = secrets.token_urlsafe()
                sessions[new_id] = dict(**pending, until=now + 600)
                return self.reply(code=303, location=url, cookie=new_id)
            if path == '/login':
                state = query.get('state', [''])[0]
                if not session or not session.get('state') or not secrets.compare_digest(state.encode(), session['state'].encode()):
                    return self.reply(code=303, location='/?error=state')
                del sessions[sid]
                if not query.get('code'):
                    return self.reply(code=303, location='/?error=denied', cookie='')
                signed_in = dict(until=now + 7200)
                try:
                    exchange(signed_in, grant_type='authorization_code', code=query['code'][0],
                             code_verifier=session['verifier'], redirect_uri=CALLBACK)
                except Problem:
                    return self.reply(code=303, location='/?error=token', cookie='')
                new_id = secrets.token_urlsafe()
                sessions[new_id] = signed_in
                return self.reply(code=303, location='/', cookie=new_id)
            if path == '/disconnect':
                sessions.pop(sid, None)
                return self.reply(code=303, location='/', cookie='')
            if path == '/status':
                return self.reply({'connected': bool(session and 'access' in session)})
            if path == '/api':
                if self.headers.get_content_type() != 'application/json':
                    raise Problem(400, 'Expected JSON.')
                size = int(self.headers.get('Content-Length', '0'))
                if not 0 < size <= 2048:
                    raise Problem(400, 'Invalid request size.')
                args = json.loads(self.rfile.read(size))
                if not isinstance(args, dict):
                    raise Problem(400, 'Invalid request.')
                return self.reply(command(session, args))
            raise Problem(404, 'Unknown route.')

    def handle_request(self):
        if 'http://' + self.headers.get('Host', '') != self.server.origin:
            raise Problem(403, 'Local access only.')
        url = urlsplit(self.path)
        if self.server.origin == SITE:
            if self.command == 'GET':
                return self.serve_site(url.path)
            raise Problem(405, 'Only GET is supported.')
        if self.command == 'GET':
            files = {'/': '_local/spotify.html', '/spotify.js': '_local/spotify.js',
                     '/spotify.css': '_local/spotify.css', '/spotify.png': '_local/spotify.png',
                     '/style.css': 'style.css'}
            if url.path in files:
                name = files[url.path]
                return self.reply((ROOT / name).read_bytes(), mime=mimetypes.guess_type(name)[0])
            if url.path not in ('/login', '/status'):
                raise Problem(404, 'Unknown route.')
        elif self.headers.get('Origin') != REMOTE or url.path not in ('/connect', '/disconnect', '/api'):
            raise Problem(403, 'Use the local Spotify page.')
        return self.account(url.path, parse_qs(url.query))

    def do_GET(self):
        try:
            self.handle_request()
        except Problem as err:
            self.reply({'error': str(err)}, err.code)
        except (ValueError, TypeError, KeyError):
            self.reply({'error': 'Invalid data or unexpected Spotify response.'}, 400)

    do_POST = do_GET


def server(origin):
    httpd = ThreadingHTTPServer((HOST, urlsplit(origin).port), Handler)
    httpd.origin = origin
    return httpd


if __name__ == '__main__':
    library.start()
    with server(SITE) as site, server(REMOTE) as remote:
        threading.Thread(target=site.serve_forever, daemon=True).start()
        print(f'BeatSync {SITE}/   Spotify {REMOTE}/   Stop with Ctrl+C', flush=True)
        try:
            remote.serve_forever()
        except KeyboardInterrupt:
            pass
