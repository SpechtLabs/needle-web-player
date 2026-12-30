# needle-web-player

A music player for the browser that runs next to [Navidrome](https://www.navidrome.org) in one container. It plays songs and playlists, and it's made for building playlists by typing. It belongs with needle for Mac, iPhone and iPad.

## Next to Navidrome

```sh
docker build -t needle-web-player .
docker run -d -p 127.0.0.1:8080:8080 -e NAVIDROME_URL=http://navidrome:4533 needle-web-player
```

The container has to reach Navidrome under that address, so put both on the same Docker network. `compose.example.yaml` has the two together. Sign in with your Navidrome name and password.

| Variable | |
| --- | --- |
| `NAVIDROME_URL` | Where Navidrome is. Required. |
| `LISTEN` | What to listen on, `:8080` unless you say otherwise. |

Put https in front of it if anything but your own machine can reach it, and have that proxy send `X-Forwarded-Proto`. Without https the session cookie travels in the clear.

## What it lets through

The server hands out the page and forwards a short list of calls: reading, streaming, covers, and making, changing and deleting playlists. Everything else gets a 403, so no scrobbles, stars, ratings, shares or settings. The list is in `server/proxy.go`.

Your password never leaves the browser. The page makes a Subsonic token and salt from it, and the server keeps those in an HttpOnly cookie that scripts can't read. That token works like a password until you change yours. Logs hold the path of a call, never its parameters.

## On your own machine

You need [mise](https://mise.jdx.dev).

```sh
mise run setup     # npm packages, exact versions
mise run demo      # the player on 127.0.0.1:4598 with a made-up library; demo / demo
mise run test      # types, queue, search, server
mise run browser   # downloads headless Chromium, for the next two
mise run check     # drives the page in it
mise run shots     # takes pictures of every page into shots/
```

`BROWSER=webkit` runs the last two in WebKit, after `mise exec -- npx playwright install webkit`.

## What it's made of

- Go for the server, standard library only. One binary holds the page, so the image has nothing else in it but certificates and weighs under 8 MB.
- Preact and its signals for the page, at 67 kB packed for everything including the font. A queue that changes in five places at once wants signals; React would've weighed more than the whole page.
- esbuild for bundling, TypeScript for checking.

The covers, names and tones in `mock/` are invented. Headings use Archivo Narrow (SIL Open Font License) where the system has no condensed font.
