# Private Spotify remote

From the project folder run `python3 demo.py`. No packages or credential files need to be added to the project.
Open [BeatSync](http://127.0.0.1:18763/) and choose **Spotify**, or go directly to the
[private remote](http://127.0.0.1:18764/). Both ports bind to this computer only.
A static server or GitHub Pages cannot run this remote.

1. Select **Connect Spotify**. The local server reads the Web API client ID from
   `~/.config/spotifast/settings.json` and starts [Spotify sign-in with PKCE](https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow).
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

Run `python3 -B -m unittest discover -s test -p test_demo.py` for offline tests with fake credentials.
The white Spotify logo comes from [Spotify’s official brand assets](https://developer.spotify.com/documentation/design).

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
The picks live only in the open remote window. Closing it or disconnecting clears them.

For hands-on mixing, use **Load demo decks** then **Play both**. The two original
eight-bar loops start at 120 and 128 BPM. Try SYNC on B to match A, then move
the crossfader or lower the bass on one deck. The loops use their built-in timing
and work without a Spotify connection. Loading files runs the actual beat tracker.
