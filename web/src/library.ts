// Everything the library holds, in memory, so that browsing and searching never wait for the server.

export interface Song {
  id: string; title: string; artist: string; artistId: string; album: string; albumId: string
  track: number; disc: number; year: number; seconds: number
  suffix: string; type: string; kbps: number; hertz: number; bits: number; bytes: number
  /** What the server said when the library was read. Libraries kept from before don't have these. */
  genres?: string[]; moods?: string[]; bpm?: number; plays?: number; rating?: number
  /** Ids of everybody on it, if it's more than one. */
  people?: string[]
}
export interface Album { id: string; name: string; artist: string; artistId: string; cover: string; year: number; created: string; songs: Song[]; seconds: number }
export interface Artist { id: string; name: string; albums: Album[]; songs: number }

/** Lower case, no accents, no punctuation. "Don't" is found by "dont". */
export function fold(s: string): string {
  return s.normalize('NFKD').replace(/(?![\u3099\u309a])[\p{Mn}'’]/gu, '').toLowerCase().replace(/ß/g, 'ss').replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/æ/g, 'ae')
    // The marks of kana make other words, so those stay and are put together again.
    .normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

const order = new Intl.Collator('en', { sensitivity: 'base', numeric: true })
export const byName = (a: string, b: string) => order.compare(a, b)
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1)
/** The last ones that came first. Many come in at the same moment, so the id decides then, and the order holds. */
export const newest = (albums: readonly Album[]) => [...albums].sort((a, b) => (a.created === b.created ? byId(a, b) : a.created < b.created ? 1 : -1))

interface Words { title: string; artist: string; album: string }

/** Whether a word begins with this. Japanese and Chinese have no spaces between words, so there every place counts. */
const begins = (spaced: string, part: string) => spaced.includes(' ' + part) || (part.charCodeAt(0) > 0x2e80 && spaced.includes(part))

export interface Found { songs: Song[]; albums: Album[]; artists: Artist[] }

export class Library {
  readonly songs: readonly Song[]
  readonly albums: readonly Album[]
  readonly artists: readonly Artist[]
  private songAt = new Map<string, Song>()
  private albumAt = new Map<string, Album>()
  private artistAt = new Map<string, Artist>()
  private words: Words[]
  private last: { query: string; hits: number[] } | null = null

  constructor(songs: Song[] = [], albums: Omit<Album, 'songs' | 'seconds'>[] = []) {
    for (const a of albums) this.albumAt.set(a.id, { ...a, songs: [], seconds: 0 })
    for (const s of songs) {
      if (this.songAt.has(s.id)) continue
      this.songAt.set(s.id, s)
      const a = this.albumAt.get(s.albumId)
      if (a) { a.songs.push(s); a.seconds += s.seconds }
    }
    const people = new Map<string, Artist>()
    for (const a of this.albumAt.values()) {
      a.songs.sort((x, y) => x.disc - y.disc || x.track - y.track)
      const id = a.artistId || a.artist
      const p = people.get(id) ?? { id, name: a.artist, albums: [], songs: 0 }
      p.albums.push(a); p.songs += a.songs.length
      people.set(id, p)
    }
    this.artists = [...people.values()].filter((p) => p.songs).sort((a, b) => byName(a.name, b.name) || byId(a, b))
    for (const p of this.artists) { p.albums.sort((a, b) => a.year - b.year || byName(a.name, b.name) || byId(a, b)); this.artistAt.set(p.id, p) }
    this.albums = this.artists.flatMap((p) => p.albums.filter((a) => a.songs.length))
    this.songs = [...this.songAt.values()].map((s) => [s, s.title] as const).sort((a, b) => byName(a[1], b[1]) || byId(a[0], b[0])).map((x) => x[0])
    this.words = this.songs.map((s) => ({ title: ' ' + fold(s.title), artist: ' ' + fold(s.artist), album: ' ' + fold(s.album) }))
  }

  song = (id: string) => this.songAt.get(id)
  album = (id: string) => this.albumAt.get(id)
  artist = (id: string) => this.artistAt.get(id)
  coverOf = (s: Song | undefined) => (s && this.albumAt.get(s.albumId)?.cover) || ''

  /** By the beginnings of words in title, artist and album, in any order. Hits in the title come first. */
  findSongs(query: string): Song[] {
    const q = fold(query), parts = q.split(' ').filter(Boolean)
    if (!parts.length) return []
    // Typing on narrows what was found before.
    const from = this.last && q.startsWith(this.last.query) ? this.last.hits : null
    const hits: number[] = [], ranked: { i: number; rank: number }[] = []
    const n = from ? from.length : this.words.length
    for (let k = 0; k < n; k++) {
      const i = from ? from[k]! : k, w = this.words[i]!
      let rank = w.title.startsWith(' ' + q) ? (w.title.length === q.length + 1 ? -2 : -1) : 0
      for (const p of parts) {
        if (w.title.startsWith(' ' + p)) continue
        if (begins(w.title, p)) rank += 1
        else if (begins(w.artist, p)) rank += 2
        else if (begins(w.album, p)) rank += 3
        else { rank = Infinity; break }
      }
      if (rank !== Infinity) { hits.push(i); ranked.push({ i, rank }) }
    }
    this.last = { query: q, hits }
    return ranked.sort((a, b) => a.rank - b.rank || a.i - b.i).map((r) => this.songs[r.i]!)
  }

  find(query: string): Found {
    const q = fold(query), parts = q.split(' ').filter(Boolean)
    if (!parts.length) return { songs: [], albums: [], artists: [] }
    const fits = (text: string) => { const t = ' ' + fold(text); return parts.every((p) => begins(t, p)) ? (t.startsWith(' ' + q) ? 0 : 1) : -1 }
    const pick = <T>(list: readonly T[], text: (x: T) => string) => list.map((x) => [x, fits(text(x))] as const).filter((x) => x[1] >= 0).sort((a, b) => a[1] - b[1]).map((x) => x[0])
    return { songs: this.findSongs(query), albums: pick(this.albums, (a) => `${a.name} ${a.artist}`), artists: pick(this.artists, (a) => a.name) }
  }
}
