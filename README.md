# BeatSync AI

Intro to AI final project. Pick a song and the page:

- finds the **tempo (BPM) and every beat** with Essentia's beat tracker (signal processing, not a neural net),
- rates the **mood** (happy, sad, relaxed, aggressive) and **danceability** with five MusiCNN neural networks,
- runs a **light show** (pulses on each beat, colored by mood) or a **rhythm game**: a 5-lane note highway
  (keys A S D F G, 1-5, or tap) with Easy / Normal / Hard charts, combo multiplier up to x4, and a graded results screen,
- lets you type the song's real BPM to see how far off the AI was.

**DJ mode** (`dj.html`): two decks with tempo (±16%, key lock), 3-band EQ, volume, an equal-power
crossfader, scrolling waveforms with the AI's beat markers, and SYNC, which matches deck tempos
(handling half/double-tempo readings) and lines up the beats once.

**Start playing when the tempo appears.** Beat tracking runs in a Web Worker. The five mood
models run next, so the light show and game can start while the colors are still being calculated.
Use **Cancel** to stop loading, or **Skip mood analysis** to keep playing with the default color.
If a mood model fails to load, the beat markers, game and playback still work.

Each DJ deck analyzes its own song independently and skips the mood models. Selecting another
file on either page stops the previous analysis for that player.

Everything runs in the browser, so it works on GitHub Pages. Songs never leave your computer.

## Run locally

```sh
python3 -m http.server 8000   # then open http://localhost:8000
```

Use a browser that supports module workers. Serve the files over HTTP so the browser can load
the worker and models. The libraries load from jsDelivr, which requires an internet connection.

## How the game makes its notes

Notes go on the beats the beat tracker found (Easy: every other beat, Hard: plus loud half-beats).
Each note's lane comes from how bright the sound is at that moment (zero-crossing rate): darker sounds
like kicks and bass go left, brighter ones like hi-hats and vocals go right.

## Self-test

Open [the browser self-test](http://localhost:8000/test.html) with the local server running.
It checks cancellation, DJ analysis, early beat delivery, tempo within 1 BPM and all five mood
scores on the included 90 and 120 BPM tracks. Run `python3 test/make_clicks.py` to regenerate them.

Run `node --test test/*.test.mjs` to check note charts, scoring and SYNC math.

## Files

- `index.html`: page and styles
- `app.js`: UI and light show
- `game.js`: rhythm game (chart builder + highway)
- `dj.html`, `dj.js`: DJ mode
- `beats.js`: shared beat math (phase, sync)
- `style.css`: shared styles
- `track.js` loads files and manages cancellation for each player
- `analyze.js` resamples audio and manages the worker
- `analysis-worker.js` computes beats, loudness, brightness and mood
- `models/`: MusiCNN (MSD) classifiers in TensorFlow.js format

## Credits and licenses

- [Essentia.js](https://mtg.github.io/essentia.js/) 0.1.3 (AGPL-3.0), loaded from jsDelivr. This repo is public, which covers AGPL's source requirement.
- Models in `models/` by the Music Technology Group, Universitat Pompeu Fabra, unmodified, non-commercial use (license in `models/LICENSE.txt`).
- [TensorFlow.js](https://www.tensorflow.org/js) 3.21 (Apache-2.0).

## Not done yet

- Microphone input (live beat tracking is a different problem).
- DJ SYNC aligns once; tracks drift slowly (use the nudge buttons).
