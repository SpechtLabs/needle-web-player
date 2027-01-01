# needle-web-player

A music player for the browser that runs next to [Navidrome](https://www.navidrome.org) in one container. It plays songs and playlists, and it's made for building playlists by typing. It belongs with [needle](https://github.com/SpechtLabs/needle) for Mac, iPhone, iPad and Apple TV, and looks and works the same.

## Next to Navidrome

```sh
docker run -d -p 127.0.0.1:8080:8080 -e NAVIDROME_URL=http://navidrome:4533 ghcr.io/spechtlabs/needle-web-player:latest
```

The container has to reach Navidrome under that address, so put both on the same Docker network. `compose.example.yaml` has the two together. Sign in with your Navidrome name and password.

| Variable | |
| --- | --- |
| `NAVIDROME_URL` | Where Navidrome is. Required unless `USER_HEADER` is set. |
| `USER_HEADER` | The header in which your proxy names whoever it signed in. See below. |
| `SHARE_DIR` | A folder for sharing playlists. See below. |
| `LISTEN` | What to listen on, `:8080` unless you say otherwise. |

Put https in front of it if anything but your own machine can reach it, and have that proxy send `X-Forwarded-Proto`. Without https the session cookie travels in the clear.

## Behind a proxy that signs people in

If Navidrome already takes its users from a header (`ND_EXTAUTH_USERHEADER`), nobody has a password to type here. Set `USER_HEADER` to the same header, and let the proxy put both on one address:

| Path | Goes to |
| --- | --- |
| `/rest`, `/api`, `/auth`, `/app`, `/share` | Navidrome |
| everything else | needle |

The page then calls Navidrome's `/rest` itself. Navidrome checks the header as before, and needle's server only hands out the page; it needs no connection to Navidrome. The short list in the next section doesn't apply in this mode, since the calls don't pass through needle. Navidrome's own page stays at `/app/`, and other Subsonic apps use the same address as always.

With Tailscale Serve that's one command per path, for example:

```sh
tailscale serve --bg --set-path /rest http://127.0.0.1:4533/rest
tailscale serve --bg --set-path / http://127.0.0.1:8080
```

and `USER_HEADER=Tailscale-User-Login`. Only the proxy may be able to reach the two ports.

## What it lets through

The server hands out the page and forwards a short list of calls: reading, streaming, covers, making, changing and deleting playlists, a song's heart, rating and plays, and an artist's rating. Everything else gets a 403, so no shares, users or settings. The list is in `server/proxy.go`.

Your password never leaves the browser. The page makes a Subsonic token and salt from it, and the server keeps those in an HttpOnly cookie that scripts can't read. That token works like a password until you change yours. Logs hold the path of a call, never its parameters.

## Other devices

Every needle that's open and signed in to the same account shows up under "Play on" in the others: this page, the apps for Mac, iPhone and iPad, and the one on an Apple TV. Pick one, and what you tap plays there. The server passes the commands on, and the music still goes straight to the device that plays it. Nobody sees devices of another account.

Devices talk through `/live`, a stream that stays open, so a proxy in front must not cut off or buffer long answers. The apps look for it at the address they have for Navidrome. That works when one address leads to both, as in the section above. If they're on two addresses, enter this server's under "Other devices" in the app's settings; `NAVIDROME_URL` has to be set then, because Navidrome checks the sign-in.

## Playlists from a description

Describe what you want to hear, in your own words, and needle writes a playlist from the songs you have. You can play it while it's being written, change it in words ("three more", "less melodic"), and save it once you like it. Until then nothing reaches Navidrome, and it stays in sight under "Not saved yet" on Home and above your playlists. A second description can wait for the first one and starts by itself. Several drafts can wait side by side, a saved playlist can be changed in words too, and one that breaks off keeps its songs and goes on from there. The sentence that sums it up is saved as the playlist's comment.

This needs an AI gateway that speaks Anthropic's Messages API. It's a setting of the server, and the page only offers it while the gateway answers.

| Variable | |
| --- | --- |
| `AI_GATEWAY_URL` | The gateway's address, without `/v1`. Leave it out and the feature isn't there. |
| `AI_MODEL` | `claude-sonnet-5-6` unless you say otherwise. Only Haiku and Sonnet are accepted. |
| `AI_KEY_FILE` | A private key as PKCS#8 PEM, Ed25519 or P-256. needle signs its own short-lived tokens with it. |
| `AI_KEY_ID` | The key's id, if the gateway knows several. |
| `AI_TOKEN_ISSUER` | `needle` unless you say otherwise. |
| `AI_TOKEN_SUBJECT` | `needle-server` unless you say otherwise. |
| `AI_TOKEN_AUDIENCE` | The gateway's address unless you say otherwise. |

The container runs as user 65532, which has to be able to read the key.

The model gets what was typed, the draft, and the titles, artists, albums, years, genres and lengths in the library. It doesn't get account names, plays, hearts or ratings. Songs and artists with one star are left out before anything is sent.

## Sharing playlists

Share a playlist with somebody who has an account on the same Navidrome, and decide whether they only listen or may add songs too. It stays your playlist, in Navidrome as before. What you add shows up on their side and what they add on yours, with a mark that says who added it. They can take out only their own songs. You can stop sharing at any time, and they can remove the playlist from their list, which changes nothing for you. needle on Mac, iPhone, iPad and Apple TV shows shared playlists as well.

Navidrome can't share with a single person, and it lets nobody but the owner change a playlist. So this takes a small plugin inside Navidrome, and a folder in which needle's server remembers who shares what.

1. Give the container a folder that stays, and set `SHARE_DIR` to it. The image has `/shares` for that, which `compose.example.yaml` uses. On the first start needle writes the file `plugin-token` into it.
2. Download `needle.ndp` from the [latest release](https://github.com/SpechtLabs/needle-web-player/releases/latest), put it into Navidrome's plugin folder (`plugins` in its data folder unless you changed it), and restart Navidrome.
3. Open the plugin in Navidrome's settings as an admin. Enter this server's address as Navidrome reaches it, for example `http://needle:8080`, and what's in `plugin-token`. Choose the people who want to share their playlists, save, and switch it on.

People stand under "Share" once they've opened needle on this server, or were chosen for the plugin. Without the plugin nothing about sharing shows.

Know what you allow with that. Navidrome lets a plugin do nearly everything the chosen people can do themselves through the Subsonic API, and for an admin that includes everybody's playlists. This one reads a playlist, adds songs to it or takes one out, and only if it belongs to the person it acts for; the source is in `plugin/`. Whoever gets hold of `plugin-token` could pose as needle's server and do those three things with the playlists of the people you chose. So keep the folder to yourself, and don't choose more people than you need.

Updating the plugin switches it off in Navidrome until you switch it on again.

## On your own machine

You need [mise](https://mise.jdx.dev).

```sh
mise run setup     # npm packages, exact versions
mise run demo      # the player on 127.0.0.1:4598 with a made-up library; demo / demo
mise run test      # types, queue, search, server
mise run browser   # downloads headless Chromium, for the next two
mise run check     # drives the page in it
mise run shots     # takes pictures of every page into shots/
mise run plugin    # the plugin for Navidrome, into plugin/dist
mise run lint      # Go, YAML and the workflows
```

`BROWSER=webkit` runs `check` and `shots` in WebKit, after `mise exec -- npx playwright install webkit`.

## Releases

Pull request titles follow [Conventional Commits](https://www.conventionalcommits.org). release-please collects them in a release pull request; merging it publishes the binaries and the image for amd64 and arm64, both signed with cosign:

```sh
cosign verify ghcr.io/spechtlabs/needle-web-player:latest \
  --certificate-identity-regexp '^https://github.com/SpechtLabs/' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

## What it's made of

- Go for the server, with one small library for the plugin's WebSocket. One binary holds the page, so the image has nothing else in it but certificates and weighs under 8 MB.
- Preact and its signals for the page, at 75 kB packed for everything including the font; the icon adds 28. A queue that changes in five places at once wants signals; React would've weighed more than the whole page.
- esbuild for bundling, TypeScript for checking.

The covers, names and tones in `mock/` are invented. Headings use Archivo Narrow (SIL Open Font License) where the system has no condensed font.

## License

[Apache 2.0](LICENSE)
