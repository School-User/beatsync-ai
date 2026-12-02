# BeatSync AI

Intro to AI final project. Pick a song and the page:

- finds the **tempo (BPM) and every beat** with Essentia's beat tracker (signal processing, not a neural net),
- rates the **mood** (happy, sad, relaxed, aggressive) and **danceability** with five MusiCNN neural networks,
- runs a **light show** (pulses on each beat, colored by mood) or a **rhythm game** (hit Space/tap on the beats the AI found),
- lets you type the song's real BPM to see how far off the AI was.

Everything runs in the browser, so it works on GitHub Pages. Songs never leave your computer.

## Run locally

```sh
python3 -m http.server 8000   # then open http://localhost:8000
```

(Opening `index.html` as a file won't work: ES modules and the models need http.)

## Self-test

`python3 test/make_clicks.py` makes 90 and 120 BPM kick-drum tracks. Serve the folder and open
`/test.html`: it prints `PASS` when both BPMs come back within 1 BPM and all mood scores are 0-1.

## Files

- `index.html`: page and styles
- `app.js`: UI, light show, rhythm game
- `analyze.js`: audio analysis (beat tracking + mood models)
- `models/`: MusiCNN (MSD) classifiers in TensorFlow.js format

## Credits and licenses

- [Essentia.js](https://mtg.github.io/essentia.js/) 0.1.3 (AGPL-3.0), loaded from jsDelivr. This repo is public, which covers AGPL's source requirement.
- Models in `models/` by the Music Technology Group, Universitat Pompeu Fabra, unmodified, non-commercial use (license in `models/LICENSE.txt`).
- [TensorFlow.js](https://www.tensorflow.org/js) 3.21 (Apache-2.0).

## Not done yet

- Microphone input (live beat tracking is a different problem).
- Analysis runs on the main thread; the page pauses while it works (about 15 s beat + a few seconds per mood model on a normal laptop, longer without a GPU).
