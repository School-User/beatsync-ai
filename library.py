"""Match Spotify songs to copies in the Music folder, for the local DJ demo. Reads files, never changes them."""
import json
import re
import secrets
import subprocess
import threading
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

MUSIC = Path.home() / 'Music'
TYPES = {'.mp3', '.m4a', '.flac', '.ogg', '.opus', '.wav'}
# Bracketed extras that do not change the recording. Others (live, remix, instrumental) stay in the title.
EXTRAS = re.compile(r'[(\[](?![^)\]]*\b(?:live|remix|instrumental|acoustic|slowed|sped)\b)'
                    r'(?:(?:with|from|music from)\b|[^)\]]*\b(?:feat|ft|featuring|remaster(?:ed)?|spotisaver|official'
                    r'|lyrics?|explicit|audio|visualizer|bonus)\b)[^)\]]*[)\]]', re.I)
SUFFIX = re.compile(r'\s+(?:-\s+(?:\d{4}\s+)?remaster.*|-\s+(?:feat|with)\b.*|(?:feat|ft)\.?\s.*)$', re.I)
SECONDS = 8   # a copy further off Spotify's length than this is a different version
songs = {}    # random id -> song, so the page never sees or asks for a path


def plain(text):
    text = unicodedata.normalize('NFKD', text.casefold())
    text = ''.join(c for c in text if not unicodedata.combining(c)).replace('&', ' and ').replace("'", '').replace('’', '')
    return ' '.join(re.findall(r'\w+', text))


def title(text):
    return plain(SUFFIX.sub('', EXTRAS.sub('', text))) or plain(text)


def names(stem, tags):
    """Possible (artist, title) pairs. Files here are named both "Artist - Title" and "Title - Artist"."""
    if tags.get('title') and tags.get('artist'):
        yield tags['artist'], tags['title']
    parts = re.split(r'\s+-\s+', stem)
    if len(parts) > 1:
        yield parts[0], ' - '.join(parts[1:])
        yield parts[-1], ' - '.join(parts[:-1])


def read(path):
    tags, seconds = {}, None
    try:
        info = json.loads(subprocess.run(
            ['ffprobe', '-v', 'error', '-show_entries', 'format=duration:format_tags:stream_tags', '-of', 'json', str(path)],
            capture_output=True, timeout=20, check=True).stdout)
        for part in [*info.get('streams', []), info.get('format', {})]:
            tags |= {k.lower(): v for k, v in part.get('tags', {}).items() if k.lower() in ('title', 'artist')}
        seconds = float(info['format']['duration'])
    except (OSError, subprocess.SubprocessError, ValueError, KeyError):
        pass    # ffprobe missing or an unreadable file: the name alone may still match
    return dict(path=path, seconds=seconds, names=keys(path.stem, tags),
                title=tags.get('title') or path.stem, artist=tags.get('artist', ''))


def keys(stem, tags):
    found = []
    for artist, name in names(stem, tags):
        # Some downloads repeat the artist: "The Weeknd - The Weeknd - Song".
        while ' - ' in name and f' {plain(artist)} ' in f" {plain(name.split(' - ')[0])} ":
            name = name.split(' - ', 1)[1]
        found.append((f' {plain(artist)} ', title(name)))
    return found


def scan(folder=None):
    try:
        files = [p for p in (folder or MUSIC).rglob('*') if p.suffix.lower() in TYPES and p.is_file()]
    except OSError:
        files = []
    with ThreadPoolExecutor(8) as pool:
        found = {secrets.token_urlsafe(12): song for song in pool.map(read, files) if song['names']}
    songs.clear()
    songs.update(found)


def listing(query=''):
    """Every song here whose artist or title has all the words in query, sorted by artist."""
    words, rows, seen = plain(query).split(), [], set()
    for key, song in list(songs.items()):
        name, artist = song['title'], song['artist']
        text = plain(f'{artist} {name}')
        if text not in seen and all(w in text for w in words):
            seen.add(text)
            rows.append(dict(name=name, artist=artist, copy=key, exact=True))
    return sorted(rows, key=lambda r: (plain(r['artist']), plain(r['name'])))


def match(name, artists, seconds):
    """(id, same length?) of the copy closest in length to the Spotify track, or None."""
    wanted, best = title(name), None
    who = [f' {plain(a)} ' for a in artists if plain(a)]
    for key, song in list(songs.items()):
        if not any(t == wanted and any(w in a for w in who) for a, t in song['names']):
            continue
        off = abs(song['seconds'] - seconds) if song['seconds'] and seconds else SECONDS + 1
        if best is None or off < best[0]:
            best = off, key
    return best and (best[1], best[0] <= SECONDS)


def start():
    threading.Thread(target=scan, daemon=True).start()
