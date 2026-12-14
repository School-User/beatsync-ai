# Private Spotify remote

From the project folder run `python3 demo.py`. It needs a `.env` file in that folder with your Spotify
Web API client ID, the 32 characters from your app's [dashboard](https://developer.spotify.com/dashboard) page:

```
SPOTIFY_CLIENT_ID=your-client-id
```

Git ignores `.env`, so it stays on your computer. Sign-in uses PKCE, so never add a client secret.

Open [BeatSync](http://127.0.0.1:18763/) and choose **Spotify**, or go directly to the
[private remote](http://127.0.0.1:18764/). Both ports bind to this computer only.
A static server or GitHub Pages cannot run this remote.

1. Select **Connect Spotify**. The local server reads the Web API client ID from
   `.env` and starts [Spotify sign-in with PKCE](https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow).
   The OAuth request includes the client ID, so keep the sign-in URL out of screenshots and screen sharing.
   Never paste a secret, access token or callback URL into the app.
2. Sign in through Spotify. Use an account authorized for the existing Spotifast registration.
   The callback is `http://127.0.0.1:18764/login`. Spotify supports
   [loopback ports with PKCE](https://developer.spotify.com/documentation/web-api/concepts/redirect_uri)
   for the same registered path. If Spotify reports a redirect mismatch, verify that callback in the app dashboard.
3. Start a song in Spotify on the intended device, then select **Refresh**. With Premium you can
   control that device from the remote. Browse your playlists, search for a track, or paste a track,
   album or playlist link. Some playlists have restricted access through the Web API.
   Playback stays in Spotify. The remote sends no timing, audio or playlist data to BeatSync’s
   other modes. See [Spotify playback restrictions](https://developer.spotify.com/documentation/web-api/reference/start-a-users-playback).
4. Select **Disconnect** to clear the local session. Stop the server with Ctrl+C to clear all
   sessions and remove the remote from service. The Spotifast configuration stays intact.
   Spotify's [app permissions](https://www.spotify.com/account/apps/) control the shared registration.
   Revoking that registration can sign Spotifast out as well.

The remote keeps tokens in server memory. Sessions expire after two hours. Reloading a static copy
of this project cannot access the private API. Keep the server on loopback and avoid public tunnels.
The API does not expose a general HTTP proxy, credential endpoint or directory listing.

Run `python3 -B -m unittest discover -s test` for offline tests with fake credentials.
The white Spotify logo comes from [Spotify’s official brand assets](https://developer.spotify.com/documentation/design).

## Choose a song from Spotify

The local **Light show & game** page and each deck on the DJ screen have **Choose from Spotify**. Browse a playlist or search, then press
**Load**. The song is matched by title and artist to your own file in `~/Music`, and that file is
loaded, so the beat tracker, game, SYNC and EQ all work. No Spotify audio is used.
The picker opens on **Songs I can use**, which lists your Music folder. Type an artist or title first to narrow it.

- **Ready to use**: your copy is within 8 seconds of Spotify's length.
- **Your copy is a different length**: often a music video or another edit.
- **Not in your Music folder**: **Play in Spotify** pauses the decks and plays it in the Spotify app.
  Starting a deck then pauses Spotify again.

The folder is read when the server starts, so restart it after adding songs. Lengths and tags need `ffprobe`.

## Spotify on the local DJ screen

Open [DJ mode](http://127.0.0.1:18763/dj.html) and select **Use Spotify**.
This pauses both file decks and opens the separate Spotify Connect controls.
Keep the DJ tab open to preserve the loaded tracks, cue positions and EQ.
In the Spotify app select the laptop as the playback device, and select the
speaker in the laptop's sound settings. Verify the active device in the remote.
**Pause Spotify and return to decks** switches back without starting local playback.
Spotify streams stay in the Spotify app. EQ, beat sync and crossfading apply to files only.

### In-class demo

Use **+ Pick** to choose up to six tracks from search, playlists or the current song.
**Present** hides the library, keeps the current track visible and requests full screen.
Press 1–6 to choose a song or Space to pause and resume. **Edit picks** returns to setup.
The picks are saved in this browser and come back after you sign in again. **Disconnect** clears them.

For hands-on mixing, use **Load demo decks** then **Play both**. The two original
eight-bar loops start at 120 and 128 BPM. Try SYNC on B to match A, then move
the crossfader or lower the bass on one deck. The loops use their built-in timing
and work without a Spotify connection. Loading files runs the actual beat tracker.

## Surround sound

Songs are stereo, so there is nothing to put behind you until they are split. Pick a song from
**Songs I can use** on the **Light show & game** page, then select **Surround**. `surround.py` runs
[Demucs](https://github.com/adefossez/demucs) (MIT), a neural network that separates vocals, drums, bass and
other instruments. It mixes them into a 5.1 file, and `spatial.js` places the channels around your head with
the browser's 3D audio and a short room echo. Use headphones. With **Head tracking** on too, everything stays
in place as you turn.

The first time takes about 15 to 30 seconds per song on the GPU. Finished songs are kept in
`/mnt/1tb/beatsync-surround/songs` (about 40 MB each) and can be deleted at any time. Demucs lives in
`/mnt/1tb/beatsync-surround/lib` and uses ComfyUI's PyTorch in `/mnt/1tb/ComfyUI/.venv`. To set it up again:

```sh
uv pip install --python /mnt/1tb/ComfyUI/.venv/bin/python --target /mnt/1tb/beatsync-surround/lib \
  --no-deps demucs julius lameenc
```

Then run `surround.py` once without `HF_HUB_OFFLINE` so it can download the model.

### Spotify

**Spotify surround** works live on any song in the Spotifast app. `spotify_surround.py` catches only Spotifast's
sound in PipeWire. Demucs splits it while it plays (`surround.py --live`), and each part comes from its own virtual
speaker: vocals in the center, drums in front, other instruments behind you. It follows **Head tracking**.

- Sound arrives about 1.1 seconds late, so pausing and skipping take a moment. Turning your head does not lag.
- It keeps the NVIDIA GPU working (about 1 GB of memory, 18 W), so plug in the laptop.
- If the GPU or Demucs is not available, it switches to a simple version: what both stereo channels share stays
  in front, and what differs goes behind you.
- Sound is only in memory. Nothing is recorded, and the light show and game still need your own files.
- `/mnt/1tb/ComfyUI/.venv/bin/python test/check_live_split.py` checks the splitter.

## Head tracking (Sony headphones)

On the local **Light show & game** page, select **Head tracking**. The song stays in front of you as you
turn your head, and the light show moves to where you look. It works with headphones that use the
[Android head tracker protocol](https://source.android.com/docs/core/interaction/sensors/head-tracker-hid-protocol),
such as the ULT WEAR and WH-1000XM5.

1. Connect the headphones to this laptop over Bluetooth and choose them as the sound output.
2. Select **Head tracking**, face the screen and select **Recenter**.
3. If the sound turns with you, or the lights go the wrong way, turn on **Reverse**.

Like AirPods, if you face a new direction for 6 seconds, that becomes the front and the sound glides there.
While the webcam sees your face, the screen stays the front instead. The sound is also aimed where your head
will be in 120 ms, to make up for Bluetooth delay. Both follow
[Android's head tracking](https://android.googlesource.com/platform/frameworks/av/+/refs/heads/main/media/libheadtracking/) (Apache-2.0).

**Use webcam** adds face tracking with MediaPipe Face Landmarker, a neural network. It finds where your face
points, removes drift from the headphones and sets **Reverse** by itself after a few head turns. It also fits the sound
to you live: the speakers stay put when you lean or move, and the difference between your ears follows your
head width, measured with your iris as a ruler (nearly the same size in everyone). It cannot measure ear shape. It also works
without the headphones. Video is processed in the browser and never saved or sent. The library loads from
jsDelivr; the model (Apache-2.0, Google) is in `models/face_landmarker/`.

Songs play slightly quieter with head tracking on, because the 3D effect would distort loud ones.
Turn off other surround processing, such as `surround on`, while using this. `python3 head.py` checks the
sensor without the page. Reading it needs `/etc/udev/rules.d/70-sony-head-tracker.rules`:

```
KERNEL=="hidraw*", SUBSYSTEM=="hidraw", KERNELS=="0005:1915:EEEE.*", TAG+="uaccess"
KERNEL=="hidraw*", SUBSYSTEM=="hidraw", KERNELS=="0005:054C:0F1E.*", TAG+="uaccess"
```

The steps to wake the sensor come from [sony-head-tracker](https://github.com/NicholasSlattery/sony-head-tracker) (MIT).
