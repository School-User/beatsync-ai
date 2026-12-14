import re
import sys
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent.parent))
import spotify_surround as s


class SpotifySurroundTest(unittest.TestCase):
    def test_every_link_joins_nodes_that_exist(self):
        for layout in (s.SIMPLE, s.SPLIT):
            text = s.config(layout, 'parts', 'headphones', '/tmp/echo.wav')
            nodes = re.findall(r'label = \w+ name = (\w+)', text)
            self.assertEqual(len(nodes), len(set(nodes)))
            links = re.findall(r'output = "(\w+):[^"]+" input = "(\w+:[^"]+)"', text)
            self.assertGreater(len(links), 40)
            self.assertEqual({n for out, into in links for n in (out, into.split(':')[0])} - set(nodes), set())
            inputs = [into for _, into in links]
            self.assertEqual(len(inputs), len(set(inputs)))      # two links into one input would replace each other

    def test_simple_surround_takes_over_when_the_split_stops(self):
        used = []

        def run(layout, target, on):
            used.append(layout)
            yield {'say': on}
            return layout is s.SPLIT
        with patch.object(s, 'node_id', return_value=None), patch.object(s, 'run', run), \
                patch.object(Path, 'is_file', return_value=True), patch.object(Path, 'is_dir', return_value=True):
            said = [item['say'] for item in s.stream('headphones')]
        self.assertEqual(used, [s.SPLIT, s.SIMPLE])
        self.assertIn('simple', said[1])

    def test_echo_is_short_and_stereo(self):
        with tempfile.TemporaryDirectory() as d:
            s.echo(Path(d, 'e.wav'))
            with wave.open(str(Path(d, 'e.wav'))) as f:
                self.assertEqual((f.getnchannels(), f.getnframes()), (2, 16800))

    def test_listener_moves(self):
        for got, want in ((s.hear(40, 0), (40, 1)), (s.hear(0, 0.5), (28.648, 1)),          # turning right
                          (s.hear(0, 0, x=0.2), (11.310, 0.981)), (s.hear(0, 0, toward=0.3), (0, 1.429)),
                          (s.hear(130, 0, toward=0.3), (140.905, 0.823)), (s.hear(40, 0, fit=1.1), (44, 1))):
            self.assertAlmostEqual(got[0], want[0], 2)
            self.assertAlmostEqual(got[1], want[1], 2)

    def test_split_never_listens_to_the_headphones(self):
        # With its channel missing, the recorder would pick up the headphones and loop the sound as an echo.
        sinks = '80\tbluez_output.1\tPipeWire\n81\tbeatsync_surround_parts\tPipeWire\n'
        with patch.object(s.surround.subprocess, 'run') as run, patch.object(s.surround.subprocess, 'Popen') as start:
            run.return_value.stdout = sinks
            with self.assertRaises(SystemExit):
                s.surround.live('beatsync_surround', 'beatsync_surround_parts', 'group')
            start.assert_not_called()

    def test_a_second_copy_does_not_start(self):
        with patch.object(s, 'node_id', return_value=5), patch.object(s.subprocess, 'Popen') as start:
            self.assertIn('already on', list(s.stream('headphones'))[0]['failed'])
            start.assert_not_called()


if __name__ == '__main__':
    unittest.main()
