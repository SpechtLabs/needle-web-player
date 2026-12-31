# Progress

State of 31 December 2026.

## Works

- Home, search, playlists, favorites, albums, artists, songs, queue, now playing and settings, in three layouts, light and dark.
- Home as in the native needle: the last playlist, songs picked for today, what was played lately, Favorites, albums that were hardly played, and what's new. The picks are a port of `Taste.swift`; its hash for the daily luck is another one, so the choice differs from the native apps'. If Navidrome has a plugin that analyses the music, songs that sound like the ones somebody likes most go first; moods and tempo count if the files are tagged. Checked against the mock only.
- Hearts, ratings and plays go to the server. They wait in the browser while it's gone. A play counts after half a song or four minutes, with the time it began.
- Covers that aren't square show their middle.
- The page asks every 30 seconds, and on coming back to it, whether something changed elsewhere.
- The queue order: the current song, "Play next" on top, "Add to queue" after those, then the rest of what was put on. A found song plays and the queue goes on afterwards.
- Building a playlist by typing, with the keyboard alone, the mouse or a finger. Drag to reorder. Undo for the queue and for playlists.
- The original file where the browser plays it, a converted one otherwise, and a line that says which.
- The server with its allowlist, and the container.
- Behind a proxy that signs people in (`USER_HEADER`): no password, and the calls go straight to Navidrome.
- Checks on every pull request, releases by release-please and GoReleaser, a signed image for amd64 and arm64.

## How it was checked

- `mise run test`: the queue, search, merging, hearts, picks, md5 and the allowlist.
- `mise run check` in headless Chromium against the mock: sign-in, typing a playlist, the list standing still, dragging, queue order, hearts, ratings, what counts as a play, picks, a wide cover, joins between songs, a refused file, a server that goes away, taking back a delete, touch, axe on every page, and a library of 50,000 songs.
- The same in headless WebKit, except real touches.
- Pictures of every page on four sizes, light and dark, plus sign-in, no playlists, 200 % text on a phone, 200 % zoom on a laptop, a phone on its side, and 320 points wide.
- The container ran read-only and without capabilities against the mock.

## Joins between songs

Two audio elements take turns, and a timer starts the second one. In Chromium, with FLAC tones on this machine, most recorded joins had nothing the check could find; one of the last run's two had both songs sounding for 5.7 ms. So it isn't sample-exact, and a busy machine can still be late. A tab in the background may be too, since browsers slow its timers down.

WebKit is open. The elements' own clocks put the next start about 2 ms from the end, but the recording had 450 to 510 ms of silence. The recording goes through Web Audio, which may cause it. Listen in Safari before trusting either number.

Exact joins would need Media Source Extensions with the FLAC repacked in the browser.

## Untested

- A real Navidrome. Everything ran against `mock/`, which follows the API as documented.
- Real conversion to Opus or MP3. The mock sends WAV instead.
- Safari, Firefox, and any real phone or tablet. iOS may stop playback behind a locked screen.
- Media keys and the lock screen, which are wired up through Media Session.
- A screen reader with a person listening. axe finds nothing, but that's not the same.

## Not there

- A playlist that's playing doesn't pick up songs you add to it later.
- Playing offline, and with it the page "Downloaded".
