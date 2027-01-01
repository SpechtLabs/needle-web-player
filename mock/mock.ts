// A small pretend Navidrome with a made-up library, on this machine only. User demo, password demo.
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { pathToFileURL } from 'node:url'
import { cover } from './covers.ts'
import { coverOf, makeLibrary, type Song } from './library.ts'
import { chord, flac, rate, wav } from './sound.ts'

export interface List { id: string; name: string; comment: string; owner: string; readonly: boolean; changed: string; songs: Song[] }
export interface Mock { server: Server; url: string; lists: List[]; calls: string[]; stars: Map<string, string>; ratings: Map<string, number>; plays: { id: string; time: number }[]; artistOf(song: string): string; song(id: string): Song | undefined; close(): Promise<void> }

/** With `header`, it takes the name a proxy sends there, and knows it once its own page was opened, like Navidrome. */
export async function startMock({ port = 4599, extra = 0, playlists = true, header = '' } = {}): Promise<Mock> {
  const albums = makeLibrary(extra), songs = albums.flatMap((a) => a.song), byId = new Map(songs.map((s) => [s.id, s]))
  const find = (title: string) => songs.find((s) => s.title === title)!
  const calls: string[] = [], known = new Set<string>()
  let count = 0
  const list = (name: string, titles: Song[], readonly = false): List => ({ id: `pl-${++count}`, name, comment: '', owner: 'demo', readonly, changed: new Date(Date.UTC(2026, 11, 1) + count * 1000).toISOString(), songs: titles })
  const lists: List[] = !playlists ? [] : [
    list('Drive to the coast', [
      'Paper Harbour', 'Tailwind', 'Lemon Arcade', 'Three Fields Over', 'Slow Elevator', 'Forty Starlings', 'Last Boat', 'Marmalade Shuffle', 'Nineteen Small Fires', 'Causeway', '月の電車', 'Rent on Saturn', 'Port Side', 'Bell, No Brakes',
      'Neon on My Good Shoes', 'Dry Creek Choir', 'Hold the Door', 'Two Rivers, One Coat', 'Gulls Over the Chandlery', 'Lights of the Other Town', 'Rideaux tirés', 'Signal', 'Tide Table, Page Nine', 'High Score Heart', 'Home Before the Rain', 'Goodnight, Breakwater',
    ].map(find)),
    list('Sunday morning, slowly', ['La chambre verte', 'Felt', 'Toast and Trombones', 'Moth Season', 'Winterkleid', 'The Kettle Solo', 'Mudflat Waltz', 'the slow one'].map(find)),
    list('Things to play for Dad', ['Honey, the Truck Won’t Start', 'Brass for Breakfast', 'Darning Song', 'The Tuner Never Came', 'Planets I Have Owed'].map(find)),
    list('Trains, boats, lifts', ['月の電車', 'Ferry Songs', 'Slow Elevator', '終電のあと', 'Between Floors'].map(find)),
    list('Kitchen, loud', ['Escalator Kiss', 'Two Eggs, One Tuba', 'Warm Hands, Bad News', 'Dynamo', 'Penthouse Blues', 'Insert Coin'].map(find)),
    list('Added this year', songs.filter((s) => s.created > '2026').slice(0, 40), true),
  ]
  // Hearts somebody gave before, the last one first.
  const stars = new Map(['Slow Elevator', 'Mudflat Waltz', 'Two Rivers, One Coat', 'Paper Harbour', 'Felt', 'Tailwind', '月の電車', 'Signal'].map((t, i) => [find(t).id, new Date(Date.UTC(2026, 11, 18) - i * 86400e3).toISOString()]))
  const ratings = new Map<string, number>(), plays: Mock['plays'] = []
  const marked = (s: Song) => { const mine = plays.filter((p) => p.id === s.id); return { ...s, ...(stars.has(s.id) ? { starred: stars.get(s.id) } : {}), ...(ratings.get(s.id) ? { userRating: ratings.get(s.id) } : {}), ...(mine.length ? { playCount: mine.length, played: new Date(Math.max(...mine.map((p) => p.time))).toISOString() } : {}) } }
  const sounds = new Map<string, Buffer>()
  // Every record is one long chord, and a song is a stretch of it.
  const samples = (s: Song, from: number) => {
    const a = albums.find((x) => x.id === s.albumId)!, before = a.song.slice(0, a.song.indexOf(s)).reduce((n, x) => n + x.duration, 0)
    return chord([110, 123.47, 130.81, 146.83, 98][Number(a.id.slice(3)) % 5]!, Math.round((before + from) * rate), Math.round((s.duration - from) * rate))
  }
  const shown = (p: List) => ({ id: p.id, name: p.name, comment: p.comment, owner: p.owner, public: false, readonly: p.readonly, songCount: p.songs.length, duration: p.songs.reduce((n, s) => n + s.duration, 0), created: p.changed, changed: p.changed })

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    let q = url.searchParams
    if (req.method === 'POST') { let b = ''; for await (const c of req) b += c; q = new URLSearchParams(b) }
    const name = url.pathname.replace(/^\/rest\//, '').replace(/\.view$/, '')
    const who = q.get('u') ?? ''
    const named = header ? String(req.headers[header.toLowerCase()] ?? '') : ''
    if (url.pathname === '/app/') { if (named) known.add(named); res.setHeader('Content-Type', 'text/html'); return res.end('<title>Navidrome</title>') }
    calls.push(name)
    const send = (body: object, status = 'ok') => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ 'subsonic-response': { status, version: '1.16.1', type: 'mock', serverVersion: '0', openSubsonic: true, ...body } })) }
    const fail = (code: number, message: string) => send({ error: { code, message } }, 'failed')
    if (named) { if (!q.get('v') || !q.get('c')) return fail(10, 'missing parameter'); if (!known.has(named)) return fail(40, 'Wrong username or password') }
    else if (!['demo', 'ben'].includes(who) || q.get('t') !== createHash('md5').update(who + q.get('s')).digest('hex')) return fail(40, 'Wrong username or password')
    const n = (k: string, d: number) => Number(q.get(k) ?? d), id = q.get('id') ?? ''
    // Demo is an admin and sees everybody's. Ben, password ben, isn't.
    const visible = who === 'ben' ? lists.filter((p) => p.owner === who) : lists, pl = visible.find((p) => p.id === (q.get('playlistId') ?? id))
    const touch = (p: List) => { p.changed = new Date().toISOString() }
    switch (name) {
      case 'ping': return send({})
      case 'getScanStatus': return send({ scanStatus: { scanning: false, count: songs.length, lastScan: '2026-12-20T00:00:00Z' } })
      case 'search3': return send({ searchResult3: { song: songs.slice(n('songOffset', 0), n('songOffset', 0) + n('songCount', 20)).map(marked) } })
      case 'getAlbumList2': return send({ albumList2: { album: albums.slice(n('offset', 0), n('offset', 0) + n('size', 10)).map(({ song: _, ...a }) => a) } })
      // The page reads all songs at once, the native apps go by album.
      case 'getAlbum': { const a = albums.find((x) => x.id === id); return a ? send({ album: { ...a, song: a.song.map(marked) } }) : fail(70, 'Album not found') }
      // Pretends that songs of about the same length sound alike.
      case 'getSonicSimilarTracks': {
        const s = byId.get(id)
        if (!s) return fail(70, 'not found')
        const far = (x: Song) => Math.abs(x.duration - s.duration)
        return send({ sonicMatch: songs.filter((x) => x.albumId !== s.albumId).sort((a, b) => far(a) - far(b)).slice(0, n('count', 10)).map((x) => ({ entry: marked(x), similarity: 1 / (1 + far(x)) })) })
      }
      case 'getPlaylists': return send({ playlists: { playlist: visible.map(shown) } })
      case 'getPlaylist': return pl ? send({ playlist: { ...shown(pl), entry: pl.songs } }) : fail(70, 'Playlist not found')
      case 'createPlaylist': {
        const s = q.getAll('songId').flatMap((i) => byId.get(i) ?? [])
        if (pl) { if (pl.readonly) return fail(50, 'Not allowed'); pl.songs = s; touch(pl); return send({ playlist: { ...shown(pl), entry: pl.songs } }) }
        const p = list(q.get('name') ?? 'No name', s); if (who) p.owner = who; touch(p); lists.push(p)
        return send({ playlist: { ...shown(p), entry: p.songs } })
      }
      case 'updatePlaylist': {
        if (!pl) return fail(70, 'Playlist not found')
        if (pl.readonly) return fail(50, 'Not allowed')
        const gone = new Set(q.getAll('songIndexToRemove').map(Number))
        pl.songs = [...pl.songs.filter((_, i) => !gone.has(i)), ...q.getAll('songIdToAdd').flatMap((i) => byId.get(i) ?? [])]
        pl.name = q.get('name') ?? pl.name; pl.comment = q.get('comment') ?? pl.comment; touch(pl)
        return send({})
      }
      case 'deletePlaylist': if (!pl) return fail(70, 'Playlist not found'); lists.splice(lists.indexOf(pl), 1); return send({})
      case 'getStarred2': return send({ starred2: { song: [...stars.keys()].flatMap((i) => byId.get(i) ?? []).map(marked) } })
      case 'getSong': return byId.has(id) ? send({ song: marked(byId.get(id)!) }) : fail(70, 'Song not found')
      case 'star': case 'unstar': {
        const all = q.getAll('id')
        if (all.some((i) => !byId.has(i))) return fail(70, 'Song not found')
        for (const i of all) if (name === 'star') stars.set(i, new Date().toISOString()); else stars.delete(i)
        return send({})
      }
      case 'getArtists': return send({ artists: { index: [{ name: '#', artist: [...new Map(albums.map((a) => [a.artistId, a.artist]))].map(([id, name]) => ({ id, name, ...(ratings.get(id) ? { userRating: ratings.get(id) } : {}) })) }] } })
      case 'setRating': if (!byId.has(id) && !albums.some((a) => a.artistId === id)) return fail(70, 'Not found'); if (n('rating', 0)) ratings.set(id, n('rating', 0)); else ratings.delete(id); return send({})
      case 'scrobble': if (!byId.has(id)) return fail(70, 'Song not found'); plays.push({ id, time: n('time', Date.now()) }); return send({})
      case 'getCoverArt': {
        const a = id.startsWith('al-') ? coverOf(id) : null, svg = a && cover(a, n('size', 600))
        if (!svg) { res.statusCode = 404; return res.end() }
        res.setHeader('Content-Type', 'image/svg+xml'); return res.end(svg)
      }
      case 'stream': {
        const s = byId.get(id)
        if (!s) return fail(70, 'Song not found')
        if (q.get('format') !== 'raw') {
          res.setHeader('Content-Type', 'audio/wav')
          return res.end(wav(samples(s, n('timeOffset', 0))))
        }
        if (s.suffix === 'wma') { res.setHeader('Content-Type', 'audio/x-ms-wma'); return res.end(Buffer.alloc(4096, 7)) }
        let b = sounds.get(id)
        if (!b) { b = flac(samples(s, 0)); if (sounds.size > 5) sounds.delete(sounds.keys().next().value!); sounds.set(id, b) }
        res.setHeader('Content-Type', 'audio/flac'); res.setHeader('Accept-Ranges', 'bytes')
        const r = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
        if (!r) { res.setHeader('Content-Length', b.length); return res.end(b) }
        const from = Number(r[1]), to = Math.min(b.length - 1, r[2] ? Number(r[2]) : b.length - 1)
        if (from >= b.length) { res.statusCode = 416; res.setHeader('Content-Range', `bytes */${b.length}`); return res.end() }
        res.statusCode = 206; res.setHeader('Content-Range', `bytes ${from}-${to}/${b.length}`); res.setHeader('Content-Length', to - from + 1)
        return res.end(b.subarray(from, to + 1))
      }
      default: res.statusCode = 501; calls.push(`UNEXPECTED ${name}`); return fail(0, `the mock doesn't know ${name}`)
    }
  })
  await new Promise<void>((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok) })
  const at = server.address()
  return {
    server, lists, calls, stars, ratings, plays, artistOf: (id) => byId.get(id)!.artistId, song: (id) => byId.get(id), url: `http://127.0.0.1:${typeof at === 'object' && at ? at.port : port}`,
    close: () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()) }),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const m = await startMock({ extra: Number(process.env.MOCK_EXTRA_SONGS ?? 0) })
  console.log(`Pretend Navidrome on ${m.url}, user demo, password demo`)
}
