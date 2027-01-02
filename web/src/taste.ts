// What somebody likes, worked out from what's in this browser, and what they might want to hear next. No model, no service: it adds up
// what was played, loved, rated and put into playlists, and compares every song with that. The same as Taste.swift in needle, where
// docs/understanding/picks.md explains it.
import { recording, type Album, type Library, type Song } from './library.ts'
import type { History } from './marks.ts'

/** Why something was picked, for a line under it. */
export type Reason = { kind: 'artist' | 'company' | 'again' | 'fresh' | 'detour' } | { kind: 'genre' | 'sound'; name: string }
export interface Pick { id: string; reason: Reason }
export interface Picks { songs: Pick[]; albums: Pick[] }
export interface Evidence {
  library: Library; history: History; playlists: readonly (readonly string[])[]; loved: ReadonlySet<string>; now: number
  rating: (s: Song) => number
  /** Stars somebody gave an artist. */
  artist?: (id: string) => number
  /** For some of `seeds`, the songs that sound like it, the closest first. */
  sounds?: Readonly<Record<string, readonly string[]>>
  /** When the library was read, and with it the server's numbers of plays. */
  read: number
}

const dayLong = 86400e3
/** Half of what a play counts is gone after this many days. */
const fading = 45
/** After this many days half of a song's value is back. */
const rests = 21
/** How much is left of a song that's to be suggested less. */
const less = 0.35

const who = (s: Song, a: Album | undefined) => (s.people?.length ? s.people : [s.artistId || s.artist || a?.artistId || a?.artist || ''])
const decadeOf = (s: Song, a: Album | undefined) => Math.floor((s.year || a?.year || 0) / 10)
/** In steps of ten. 70 and 140 are often the same song counted differently, so everything is brought between 80 and 160. */
function tempoOf(s: Song): number | undefined {
  let b = s.bpm ?? 0
  if (b < 30 || b > 300) return undefined
  while (b < 80) b *= 2
  while (b >= 160) b /= 2
  return Math.floor(b / 10)
}
const moodsOf = (s: Song) => [...new Set((s.moods ?? []).map((m) => m.toLowerCase()))]
/** How many songs a server is asked about. */
const seedCount = 12
const add = <K>(m: Map<K, number>, k: K, n: number) => m.set(k, (m.get(k) ?? 0) + n)

/** Brings weights to at most 1, so that artists, genres and decades can be added up. A sum is divided by the root of how many songs there are:
    fifty plays spread over a huge genre say less than over a small one, and the root keeps one lucky song from winning. */
function level<K>(w: Map<K, number>, size: (k: K) => number): Map<K, number> {
  let top = 0
  for (const [k, v] of w) { const x = v / Math.sqrt(size(k)); w.set(k, x); if (x > top) top = x }
  for (const [k, v] of w) w.set(k, Math.max(-1, top > 0 ? v / top : v))
  return w
}

/** Between 0 and 1, always the same for the same song on the same day. */
export function chance(id: string, day: number): number {
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193)
  h ^= Math.imul(day, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

export class Taste {
  /** Something is known. Without that, everything is as good as anything else. */
  readonly isInformed: boolean
  private e: Evidence
  private artists = new Map<string, number>()
  private genres = new Map<string, number>()
  private decades = new Map<number, number>()
  private company: Map<string, number>
  private last = new Map<string, number>()
  private moods = new Map<string, number>()
  private tempos = new Map<number, number>()
  /** How much a song sounds like one that's liked, from 0 to 1, and which one that is. */
  private sounds = new Map<string, { much: number; like: string }>()
  /** The songs liked most, to ask a server what sounds like them. At most two by an artist. */
  readonly seeds: string[] = []

  constructor(e: Evidence) {
    this.e = e
    const { library: lib, history: h, now } = e, faded = (at: number) => 0.5 ** (Math.max(0, now - at) / dayLong / fading)
    // How much each song speaks for itself.
    const weight = new Map<string, number>(), own = new Map<string, number>()
    for (const p of h.plays) {
      if (h.since && p.at >= h.since && p.at <= e.read) add(own, p.song, 1)
      // What comes after the moment this is made for doesn't count yet.
      if (p.at > now) continue
      add(weight, p.song, (p.whole ? 1 : 0.6) * faded(p.at))
      this.last.set(p.song, Math.max(this.last.get(p.song) ?? 0, p.at))
    }
    for (const p of h.skips) if (p.at <= now) add(weight, p.song, -0.4 * faded(p.at))
    for (const l of e.playlists) for (const id of l) add(weight, id, 0.7)
    for (const id of e.loved) add(weight, id, 2.5)

    const often = { artist: new Map<string, number>(), genre: new Map<string, number>(), decade: new Map<number, number>(), mood: new Map<string, number>(), tempo: new Map<number, number>() }
    const dear: { id: string; who: string; w: number }[] = []
    for (const a of lib.albums) for (const s of a.songs) {
      let w = weight.get(s.id) ?? 0
      // Plays from other apps are only a number without a date, so they count less, and less the more there are. Our own are in that number as well.
      const n = (s.plays ?? 0) - (own.get(s.id) ?? 0), r = e.rating(s), genres = s.genres ?? [], d = decadeOf(s, a)
      if (n > 0) w += 0.35 * Math.log2(1 + n)
      w += r === 5 ? 1.5 : r === 4 ? 0.8 : r === 2 ? -0.8 : r === 1 ? -1.5 : 0
      if (w > 0 && r !== 1) dear.push({ id: s.id, who: who(s, a)[0]!, w })
      const moods = moodsOf(s), t = tempoOf(s)
      for (const x of moods) { add(often.mood, x, 1); if (w) add(this.moods, x, w / moods.length) }
      if (t) { add(often.tempo, t, 1); if (w) add(this.tempos, t, w) }
      for (const x of who(s, a)) { add(often.artist, x, 1); if (w) add(this.artists, x, w) }
      for (const x of genres) { add(often.genre, x, 1); if (w) add(this.genres, x, w / genres.length) }
      if (d) { add(often.decade, d, 1); if (w) add(this.decades, d, w) }
    }
    level(this.artists, (k) => often.artist.get(k) ?? 1); level(this.genres, (k) => often.genre.get(k) ?? 1); level(this.decades, (k) => often.decade.get(k) ?? 1)
    level(this.moods, (k) => often.mood.get(k) ?? 1)
    // 118 and 122 are the same to anybody listening, so what's next to it counts half.
    const around = (m: Map<number, number>, t: number) => (m.get(t) ?? 0) + 0.5 * ((m.get(t - 1) ?? 0) + (m.get(t + 1) ?? 0))
    this.tempos = level(new Map([...often.tempo.keys()].map((t) => [t, around(this.tempos, t)])), (t) => around(often.tempo, t))

    const by = new Map<string, number>()
    for (const x of dear.sort((x, y) => y.w - x.w || (x.id < y.id ? 1 : -1))) {
      if (this.seeds.length >= seedCount) break
      if ((by.get(x.who) ?? 0) >= 2 || e.artist?.(x.who) === 1) continue
      add(by, x.who, 1); this.seeds.push(x.id)
    }
    // The first in a list counts fully, the last one half. Only the order is used: how servers count closeness differs.
    for (const id of this.seeds) {
      const like = e.sounds?.[id], title = lib.song(id)?.title
      if (like && title) like.forEach((x, i) => { const much = 1 - (0.5 * i) / like.length; if (x !== id && much > (this.sounds.get(x)?.much ?? 0)) this.sounds.set(x, { much, like: title }) })
    }
    // Somebody said so themselves. That weighs more than what they happened to play.
    for (const a of often.artist.keys()) {
      const by = { 5: 0.6, 4: 0.3, 2: -0.3 }[e.artist?.(a) ?? 0]
      if (by) this.artists.set(a, Math.max(-1, Math.min(1, (this.artists.get(a) ?? 0) + by)))
    }
    this.isInformed = [...this.artists.values()].some((v) => v > 0)

    // Who shares playlists with artists that are liked.
    const seats = new Map<string, { sum: number; n: number }>(), liked = (a: string) => Math.max(0, this.artists.get(a) ?? 0)
    for (const l of e.playlists) {
      const here = new Set(l.flatMap((id) => { const s = lib.song(id); return s ? [who(s, lib.album(s.albumId))[0]!] : [] }))
      if (here.size < 2) continue
      let all = 0
      for (const a of here) all += liked(a)
      for (const a of here) { const v = seats.get(a) ?? { sum: 0, n: 0 }; seats.set(a, { sum: v.sum + (all - liked(a)) / (here.size - 1), n: v.n + 1 }) }
    }
    this.company = level(new Map([...seats].map(([k, v]) => [k, v.sum / v.n])), () => 1)
  }

  /** How well a song fits, from about -1 to 1, and what speaks for it most. */
  fit(s: Song, a: Album | undefined): { score: number; reason: Reason } {
    let artist = -Infinity, beside = -Infinity, genre = -Infinity, name = ''
    for (const x of who(s, a)) { artist = Math.max(artist, this.artists.get(x) ?? 0); beside = Math.max(beside, this.company.get(x) ?? 0) }
    for (const x of s.genres ?? []) { const w = this.genres.get(x) ?? 0; if (w > genre) { genre = w; name = x } }
    if (genre === -Infinity) genre = 0
    const heard = this.sounds.get(s.id)
    const parts: [number, Reason][] = [[0.42 * artist, { kind: 'artist' }], [0.33 * genre, { kind: 'genre', name }], [0.15 * beside, { kind: 'company' }], [0.25 * (heard?.much ?? 0), { kind: 'sound', name: heard?.like ?? '' }]]
    const best = parts.reduce((x, y) => (y[0] > x[0] ? y : x))
    // Mood and tempo take their share from the rest. A song without those tags is judged by the rest alone, and has no disadvantage.
    let rest = parts[0]![0] + parts[1]![0] + parts[2]![0] + 0.1 * (this.decades.get(decadeOf(s, a)) ?? 0), feel = 0
    const moods = moodsOf(s), t = tempoOf(s)
    if (moods.length) { feel += (0.12 * moods.reduce((n, x) => n + (this.moods.get(x) ?? 0), 0)) / moods.length; rest *= 0.88 }
    if (t) { feel += 0.06 * (this.tempos.get(t) ?? 0); rest *= 0.94 }
    return { score: rest + feel + parts[3]![0], reason: best[0] > 0 ? best[1] : { kind: 'detour' } }
  }

  /** 0 for never, less than 1 for less. The song and everybody who plays on it count. */
  private welcome(s: Song, a: Album | undefined) {
    const r = [this.e.rating(s), ...who(s, a).map((x) => this.e.artist?.(x) ?? 0)]
    return r.includes(1) ? 0 : r.reduce((n, x) => (x === 2 ? n * less : n), 1)
  }

  /** 0 right after a play, near 1 once it has rested. Something never heard is a little more than that. */
  private appetite(id: string) { const at = this.last.get(id); return at === undefined ? 1.15 : 1 - 0.5 ** (Math.max(0, this.e.now - at) / dayLong / rests) }

  /** The same all day, another choice tomorrow. */
  picks(count = 25, albumCount = 12): Picks {
    const { library: lib, now, loved } = this.e, day = Math.floor((now - new Date(now).getTimezoneOffset() * 60e3) / dayLong)
    interface Candidate { song: Song; who: string; fits: number; open: number; score: number; reason: Reason }
    let pool: Candidate[] = []
    const shelf: { album: Album; score: number; reason: Reason }[] = []
    for (const a of lib.albums) {
      let sum = 0, heard = 0, chances = 0, best: { score: number; reason: Reason } | undefined
      // Three months after it came into the library an album isn't news any more.
      const born = Date.parse(a.created), news = Number.isNaN(born) ? 0 : Math.max(0, 1 - Math.max(0, now - born) / dayLong / 90)
      for (const s of a.songs) {
        const f = this.fit(s, a), open = this.welcome(s, a)
        chances += open
        sum += f.score
        if (!best || f.score > best.score) best = f
        if (this.last.has(s.id) || s.plays) heard++
        if (!open) continue
        const known = this.last.has(s.id) || loved.has(s.id), value = f.score + 0.12 * news + 0.25
        pool.push({ song: s, who: who(s, a)[0]!, fits: f.score, open, score: (value > 0 ? value * open : value) * this.appetite(s.id) * (0.75 + 0.5 * chance(s.id, day)), reason: known && f.score > 0 ? { kind: 'again' } : news > 0.3 && f.score > 0.1 ? { kind: 'fresh' } : f.reason })
      }
      if (best && chances && heard * 4 <= a.songs.length) shelf.push({ album: a, score: sum / a.songs.length + 0.3 * news + 0.15 * chance(a.id, day) - 0.5 * (1 - chances / a.songs.length), reason: news > 0.3 ? { kind: 'fresh' } : best.reason })
    }
    // Interludes and hour-long mixes don't belong between songs, unless there's hardly anything else.
    const proper = pool.filter((x) => !x.song.seconds || (x.song.seconds >= 75 && x.song.seconds <= 1200))
    if (proper.length >= count) pool = proper

    // Songs, best first, but never many from one place: two by an artist, one from an album. If the library is too small for that, the rule loosens.
    pool.sort((x, y) => y.score - x.score || (x.song.id < y.song.id ? 1 : -1))
    // One that came as a single and on the album is the same song to whoever listens.
    const once = new Set<string>()
    pool = pool.filter((x) => { const k = recording(x.song); return !once.has(k) && once.add(k) })
    const taken = new Set<string>(), detours = this.isInformed ? Math.floor(count / 6) : 0, byArtist = new Map<string, number>(), byAlbum = new Map<string, number>()
    let picked: { pick: Pick; who: string }[] = []
    for (let loose = 1; loose <= 4 && picked.length < count - detours; loose++) for (const x of pool) {
      if (picked.length >= count - detours) break
      if (taken.has(x.song.id) || (byArtist.get(x.who) ?? 0) >= (this.e.artist?.(x.who) === 2 ? 1 : 2 * loose) || (byAlbum.get(x.song.albumId) ?? 0) >= loose) continue
      add(byArtist, x.who, 1); add(byAlbum, x.song.albumId, 1); taken.add(x.song.id)
      picked.push({ pick: { id: x.song.id, reason: this.isInformed ? x.reason : { kind: 'detour' } }, who: x.who })
    }
    // A few from elsewhere: never heard, by artists that don't score. Otherwise taste only ever confirms itself. One that sounds like
    // something liked is a better guess than any other.
    const usual = new Set(picked.map((p) => p.who)), others = new Set<string>()
    if (detours) for (const { x } of pool.filter((x) => !this.last.has(x.song.id) && !taken.has(x.song.id) && x.fits > -0.2 && x.open === 1).map((x) => ({ x, luck: chance(x.song.id, day + 7) + 0.5 * (this.sounds.get(x.song.id)?.much ?? 0) })).sort((a, b) => b.luck - a.luck)) {
      if (others.size >= detours) break
      if (usual.has(x.who) || others.has(x.who)) continue
      others.add(x.who)
      picked.splice(Math.min(picked.length, others.size * 6 - 1), 0, { pick: { id: x.song.id, reason: { kind: 'detour' } }, who: x.who })
    }
    // The same artist not again within four songs, where that's possible.
    const songs: { pick: Pick; who: string }[] = []
    while (picked.length) {
      const before = songs.slice(-3).map((p) => p.who)
      let i = picked.findIndex((p) => !before.includes(p.who))
      if (i < 0) i = Math.max(0, picked.findIndex((p) => p.who !== before.at(-1)))
      songs.push(picked[i]!); picked = picked.toSpliced(i, 1)
    }

    shelf.sort((x, y) => y.score - x.score || (x.album.id < y.album.id ? 1 : -1))
    const albums = new Map<string, Pick>(), seen = new Map<string, number>()
    for (const limit of [1, 3, Infinity]) for (const x of shelf) {
      if (albums.size >= albumCount) break
      const a = x.album.artistId || x.album.artist
      if (albums.has(x.album.id) || (seen.get(a) ?? 0) >= limit) continue
      add(seen, a, 1); albums.set(x.album.id, { id: x.album.id, reason: this.isInformed ? x.reason : { kind: 'fresh' } })
    }
    return { songs: songs.map((p) => p.pick), albums: [...albums.values()] }
  }
}
