"""Song matching, with made-up files."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import library


class Matching(unittest.TestCase):
    def setUp(self):
        self.addCleanup(library.songs.clear)

    def load(self, *files):
        with tempfile.TemporaryDirectory() as folder:
            for name in files:
                (Path(folder) / name).touch()
            with patch.object(library, 'read', lambda p: dict(library_read(p), seconds=lengths.get(p.name))):
                library.scan(Path(folder))

    def found(self, *args):
        hit = library.match(*args)
        self.exact = bool(hit and hit[1])
        return hit and library.songs[hit[0]]['path'].name

    def test_names(self):
        lengths.clear()
        self.load('Don Toliver - No Idea.mp3', 'You Right - Doja Cat; The Weeknd.flac', 'notes.txt', 'untitled.mp3',
                  'Travis Scott, Young Thug - Skyfall (feat. Young Thug) (SPOTISAVER).mp3', "BABY I'M BACK - The Kid LAROI.flac",
                  'Beyoncé - Déjà Vu (feat. JAY-Z).mp3', 'The Weeknd - Alone Again (Live).mp3',
                  'The Weeknd - The Weeknd - Gasoline (Live on The Late Show with Someone).opus',
                  'The Weeknd - The Weeknd, Justice - Wake Me Up (Audio).opus')
        self.assertEqual(self.found('No Idea', ['Don Toliver'], 180), 'Don Toliver - No Idea.mp3')
        self.assertEqual(self.found('You Right', ['Doja Cat', 'The Weeknd'], 186), 'You Right - Doja Cat; The Weeknd.flac')
        self.assertTrue(self.found('Skyfall (feat. Young Thug)', ['Travis Scott'], 1))
        self.assertTrue(self.found('BABY I’M BACK', ['The Kid LAROI'], 1))
        self.assertTrue(self.found('Deja Vu - 2011 Remaster', ['Beyonce'], 1))
        self.assertTrue(self.found('Alone Again (Live)', ['The Weeknd'], 1))
        self.assertTrue(self.found('Wake Me Up (feat. Justice)', ['The Weeknd', 'Justice'], 1))
        for wrong in [('Gasoline', ['The Weeknd']), ('No Idea', ['Other']), ('No', ['Don Toliver']), ('Alone Again', ['The Weeknd']),
                      ('No Idea (Instrumental)', ['Don Toliver']), ('No Idea', [''])]:
            self.assertIsNone(self.found(*wrong, 180), wrong)

    def test_length_picks_the_version(self):
        lengths.update({'A - Song.mp3': 200, 'A - Song.flac': 203, 'B - Song.mp3': 300})
        self.load('A - Song.mp3', 'A - Song.flac', 'B - Song.mp3')
        self.assertEqual(self.found('Song', ['A'], 204), 'A - Song.flac')
        self.assertTrue(self.exact)
        self.assertEqual(self.found('Song', ['B'], 200), 'B - Song.mp3')
        self.assertFalse(self.exact)


lengths = {}


def library_read(path):
    return dict(path=path, names=library.keys(path.stem, {}))


class Listing(unittest.TestCase):
    def test_filters_and_hides_duplicates(self):
        songs = {str(i): dict(title=t, artist=a) for i, (a, t) in enumerate(
            [('Don Toliver', 'No Idea'), ('Don Toliver', 'No Idea'), ('Daft Punk', 'One More Time')])}
        with patch.dict(library.songs, songs, clear=True):
            self.assertEqual([r['name'] for r in library.listing()], ['One More Time', 'No Idea'])
            self.assertEqual([r['name'] for r in library.listing('toliver IDEA')], ['No Idea'])


if __name__ == '__main__':
    unittest.main()
