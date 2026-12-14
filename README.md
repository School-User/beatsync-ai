# BeatSync AI

Intro to AI final project. Pick a song and the page:

- finds the **tempo (BPM) and every beat** with Essentia's beat tracker (signal processing, not a neural net),
- rates the **mood** (happy, sad, relaxed, aggressive) and **danceability** with five MusiCNN neural networks,
- runs a **light show** (pulses on each beat, colored by mood) or a **rhythm game**: a 5-lane note highway
  (keys A S D F G, 1-5, or tap) with Easy / Normal / Hard charts, combo multiplier up to x4, and a graded results screen,
- lets you type the song's real BPM to see how far off the AI was.

**DJ mode** (`dj.html`): two decks with tempo (±16%, key lock), 3-band EQ, volume, an equal-power
crossfader, scrolling waveforms with the AI's beat markers, and SYNC, which matches deck tempos
(handling half/double-tempo readings) and keeps the beats aligned during playback.
Press SYNC again or adjust the following deck’s tempo to stop syncing.
No songs handy? **Load demo decks** puts two original loops on the decks, at 120 and 128 BPM.

**Start playing when the tempo appears.** Beat tracking runs in a Web Worker. The five mood
models run next, so the light show and game can start while the colors are still being calculated.
Use **Cancel** to stop loading, or **Skip mood analysis** to keep playing with the default color.
If a mood model fails to load, the beat markers, game and playback still work.

Each DJ deck analyzes its own song independently and skips the mood models. Selecting another
file on either page stops the previous analysis for that player.

Local files stay in your browser. The app works on GitHub Pages without a backend.

## YouTube Music links

Open [YouTube Music mode](youtube.html), paste a shared song or public playlist link from YouTube
Music or YouTube, and select **Load player**. Press play in the embedded YouTube player.

- Tap **Tap beat** at least four times. More taps improve the tempo estimate. If you know
  the BPM, enter it and press **Set beat here** on a beat. Choose Light show or Rhythm game.
- BeatSync automatically saves manual timing in this browser for each video. Replaying the song,
  including in a playlist, restores its chart. **Forget chart** deletes that song’s saved timing.
- Tap **Realign on beat** if the tempo is right but the notes are out of sync. If the music
  changes speed, open **Tempo changes**, enter the new BPM and select **Add change here** on
  the first beat of the new section. Tapping and **Set beat here** edit the current section.
  Seeking or adjusting timing resets the game score.
- Under **Timing and device delay**, adjust one song’s offset or calibrate all YouTube songs
  for your speakers or headphones. **Start clicks** pauses the player. Tap along for 12 clicks,
  then choose **Apply** to use the estimate. It reflects both output delay and how you tap.
  Fine-tune by hand if needed, especially after changing audio devices.
- **Copy chart link** includes the video ID, tempo changes, beat timing and song offset.
  Device settings, files and mood results stay private. The recipient can preview a shared chart
  before saving. A localhost link only works where the app is running at that same address.
- For changing tempos, music-driven lanes and mood colors, expand **Use AI with a matching file**
  and choose your own copy of the same recording. BeatSync analyzes that file locally while the
  YouTube player provides playback. A video with a two-second intro needs a +2000 ms offset
  if the local recording starts immediately.
- A watch link selects one video even if it contains a radio mix. To play a playlist,
  share the playlist page itself. Some videos or playlists cannot be embedded.
  If the player has keyboard focus, click the game canvas before using the lane keys.

This mode uses the [YouTube IFrame Player API](https://developers.google.com/youtube/iframe_api_reference)
for playback and timing. It connects to YouTube only after you select **Load player**.
It does not sign in to your library, extract stream audio, analyze the stream, or route it
through the DJ decks. See [YouTube’s developer policies](https://developers.google.com/youtube/terms/developer-policies).

## Spotify (school demo only)

[Spotify mode](spotify.html) plays a song, album or playlist through Spotify's Web Playback SDK and
times the light show and game from your taps. It needs Spotify Premium and a Spotify app of your own.

1. Open the page at `http://127.0.0.1:8000/spotify.html` (Spotify does not accept `localhost`).
2. Add the redirect URI shown on the page to your app in the [Spotify dashboard](https://developer.spotify.com/dashboard).
3. Paste your client ID and select **Connect Spotify**.

The client ID is saved only in your browser, and sign-in uses PKCE, so there is no client secret.
Never commit either one. **Disconnect and forget client ID** removes it.

Spotify's [developer policy](https://developer.spotify.com/policy) restricts games and visual
synchronization. This mode is a temporary class demo, to be removed afterwards.

## Live lights

[Live lights](live.html) uses the microphone, so the light show can follow any music playing in the room.
Select **Start listening** and allow the microphone. It finds beats from sudden jumps in loudness and
estimates the tempo from how often they repeat. This is simple signal processing, separate from the
beat tracker and mood models used for song files. Very fast songs may show half their tempo.
Sound is measured on the device and dropped. Nothing is recorded or uploaded.

## Face tracking and 3D sound

On the main page, **Face tracking + 3D sound** uses the webcam and works best with headphones. MediaPipe Face
Landmarker, a neural network, finds where your face points and where you sit. The song then plays through virtual
speakers that stay in place when you turn, lean or move, and the light show follows your gaze. It also estimates
your head width, using your iris as a ruler, to fit the difference between your ears.

The video is processed in the browser and never saved or sent. The library loads from jsDelivr when you start it.

## Run locally

For the **private Spotify remote**, run `python3 demo.py` and open [the local demo](http://127.0.0.1:18763/).
See [setup and disconnect instructions](_local/README.md). The remote uses Spotify Connect and the
client ID in your own `.env` file, which Git ignores. For the static app alone, use the server below.

```sh
python3 -m http.server 8000 --bind 127.0.0.1   # then open http://localhost:8000
```

Use a browser that supports module workers. Serve the files over HTTP so the browser can load
the worker and models. The libraries load from jsDelivr, which requires an internet connection.

## Try a round without uploading a song

Select **Try demo** or open [Neon Loop](./#demo). Choose **Rhythm game**, set the
difficulty, and press play. The 18-second synth track and its 120 BPM chart work
offline once loaded. **Analyze demo with AI** runs the usual beat tracker and
mood models on the same audio. Loading those libraries may require internet access.

Play with A S D F G, the number keys 1–5, or the five colored pads. At the end
you can check your timing, see your best combo and select **Play again**.
Full rounds save the best score for each chart and difficulty in this browser.
Seeking past notes starts a practice run.

## How the game makes its notes

Notes go on the beats the beat tracker found (Easy: every other beat, Hard: plus loud half-beats).
Each note's lane comes from how bright the sound is at that moment (zero-crossing rate): darker sounds
like kicks and bass go left, brighter ones like hi-hats and vocals go right.

## Self-test

Open [the browser self-test](http://localhost:8000/test.html) with the local server running.
It checks cancellation, DJ analysis, early beat delivery, tempo within 1 BPM and all five mood
scores on the included 90 and 120 BPM tracks. Run `python3 test/make_clicks.py` to regenerate them.

Open [the playlist test](http://localhost:8000/test/playlist.html) to test chart recall, stale
player events, tempo changes, sharing, game replay and playback errors with a simulated player and isolated storage.

Run `node --test test/*.test.mjs` to check charts, scoring, SYNC math, YouTube link parsing and tap tempo, plus beat maps, calibration, storage and sharing.

## Files

- `index.html`: page and styles
- `app.js` manages local playback and results
- `demo-track.js` generates the original demo track and its chart in a worker
- `stage.js` runs the shared light show and game
- `youtube.html` and `youtube.js` connect the YouTube player to the stage
- `spotify.html`, `spotify.js` and `spotify-auth.js` run the Spotify demo and its sign-in
- `youtube-beats.js` parses links and builds practice charts from user timing
- `beat-map.js` calculates beat times across tempo changes
- `charts.js` validates, saves and shares manual timing
- `calibrate.js` estimates device delay from taps
- `live.html`, `live.js`, `live-beat.js`: microphone light show
- `game.js`: rhythm game (chart builder + highway)
- `dj.html`, `dj.js`: DJ mode
- `head.js`, `face.js`, `spatial.js`: webcam face tracking and 3D sound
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
- [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) 1.4.0 and the Face Landmarker model in `models/face_landmarker/`, by Google (Apache-2.0).
- Head movement prediction and recentering follow the method in [Android's head tracking](https://android.googlesource.com/platform/frameworks/av/+/refs/heads/main/media/libheadtracking/) (Apache-2.0).
- [Demucs](https://github.com/adefossez/demucs) (MIT), installed separately, splits songs for the local surround mode.
- The way to wake the Sony head sensor comes from [sony-head-tracker](https://github.com/NicholasSlattery/sony-head-tracker) (MIT).

## Not done yet

- DJ SYNC follows the detected beats. Use the nudge buttons if the markers are off.
