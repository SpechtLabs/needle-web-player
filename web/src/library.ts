// Everything the library holds, in memory, so that browsing and searching never wait for the server.

export interface Song {
  id: string; title: string; artist: string; artistId: string; album: string; albumId: string
  track: number; disc: number; year: number; seconds: number
  suffix: string; type: string; kbps: number; hertz: number; bits: number; bytes: number
  /** What the server said when the library was read. Libraries kept from before don't have these. */
  genres?: string[]; moods?: string[]; bpm?: number; plays?: number; rating?: number
  /** Ids of everybody on it, if it's more than one. */
  people?: string[]
  /** Their names, in the same order. */
  names?: string[]
  /** Who produced it without being on it. */
  makers?: Person[]
}
export interface Album { id: string; name: string; artist: string; artistId: string; cover: string; year: number; created: string; songs: Song[]; seconds: number; people?: string[]; names?: string[] }
/** `albums` stand under this name, alone or with others. `all` has every song with them once, and `guest` counts those on albums of others, and `made` are songs they only produced. */
export interface Artist { id: string; name: string; albums: Album[]; songs: number; all: Song[]; guest: number; made: Song[] }
/** Stands in the list of artists: with an album, or on a few songs. Everybody else is found by name. */
export const isListed = (a: Artist) => a.albums.length > 0 || a.all.length >= 3
export interface Person { id: string; name: string }

/** Everybody on a song or an album, in the order of the credit, as the server links them. No name is taken apart here. */
export function peopleOf(x: { artist: string; artistId: string; people?: string[]; names?: string[] }): Person[] {
  return x.people && x.names?.length === x.people.length ? x.people.map((id, i) => ({ id, name: x.names![i]! })) : [{ id: x.artistId || x.artist, name: x.artist }]
}

/** A piece of a credit: a name that leads somewhere, or the words between names. */
export interface CreditPart { text: string; id?: string }
/** Finds the linked names in the line as it was written, "A feat. B". If one of them isn't in there, the line is made of the names. */
export function credit(line: string, people: Person[]): CreditPart[] {
  if (people.length < 2) return people.length ? [{ text: line || people[0]!.name, id: people[0]!.id }] : line ? [{ text: line }] : []
  const low = line.toLowerCase(), taken: { from: number; to: number; id: string }[] = [], letter = /\p{L}/u
  // Long names first, so that "Ann" isn't found inside "Ann Lee".
  for (const p of [...people].sort((a, b) => b.name.length - a.name.length)) {
    const name = p.name.toLowerCase()
    for (let at = low.indexOf(name); at >= 0; at = low.indexOf(name, at + 1)) {
      const to = at + name.length
      if (letter.test(line[at - 1] ?? '') || letter.test(line[to] ?? '') || taken.some((t) => at < t.to && to > t.from)) continue
      taken.push({ from: at, to, id: p.id }); break
    }
  }
  if (low.length !== line.length || taken.length !== people.length) return people.flatMap((p, i) => [...(i ? [{ text: i === people.length - 1 ? ' & ' : ', ' }] : []), { text: p.name, id: p.id }])
  const out: CreditPart[] = []
  let at = 0
  for (const t of taken.sort((a, b) => a.from - b.from)) { if (at < t.from) out.push({ text: line.slice(at, t.from) }); out.push({ text: line.slice(t.from, t.to), id: t.id }); at = t.to }
  if (at < line.length) out.push({ text: line.slice(at) })
  return out
}

/** The same for a song that came as a single and again on the album. Whoever gets songs picked wants to hear it once. */
export const recording = (s: Song) => `${fold(s.title) || s.id}\n${fold(peopleOf(s)[0]!.name)}`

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

/** Without the article and the "and" that somebody may type for "&". */
const bare = (s: string) => { const w = s.split(' ').filter((x) => x && x !== 'and'); return (w.length > 1 && w[0] === 'the' ? w.slice(1) : w).join(' ') }
const partsOf = (query: string) => { const all = fold(query).split(' ').filter(Boolean), some = all.filter((p) => p !== 'the' && p !== 'and'); return some.length ? some : all }
const rankOf = (name: string, whole: string) => { const n = bare(name), w = bare(whole); return n === w ? 0 : n.startsWith(w) ? 1 : 2 }
/** How well a name fits: 3 is the whole name, 2 its beginning, 1 words further in, 0 not at all. */
export function fit(name: string, query: string): 0 | 1 | 2 | 3 {
  const n = fold(name), parts = partsOf(query)
  return parts.length && parts.every((p) => begins(' ' + n, p)) ? ((3 - rankOf(n, fold(query))) as 1 | 2 | 3) : 0
}
/** One letter wrong, missing, too many or swapped with the next, two from eight letters on. Short words have to be right. */
export function isNear(typed: string, word: string): boolean {
  const most = typed.length < 4 ? 0 : typed.length < 8 ? 1 : 2, w = word.length > typed.length + most ? word.slice(0, typed.length) : word
  if (Math.abs(w.length - typed.length) > most) return false
  let before: number[] = [], last = Array.from({ length: w.length + 1 }, (_, i) => i)
  for (let i = 1; i <= typed.length; i++) {
    const row = [i]
    for (let j = 1; j <= w.length; j++) {
      row[j] = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (typed[i - 1] === w[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && typed[i - 1] === w[j - 2] && typed[i - 2] === w[j - 1]) row[j] = Math.min(row[j]!, before[j - 2]! + 1)
    }
    before = last; last = row
  }
  return last[w.length]! <= most
}

interface Words { title: string; artist: string; album: string }

/** Whether a word begins with this. Japanese and Chinese have no spaces between words, so there every place counts. */
const begins = (spaced: string, part: string) => spaced.includes(' ' + part) || (part.charCodeAt(0) > 0x2e80 && spaced.includes(part))

/** `together` are artists named side by side in the query who share songs. `isClose`: nothing is called that, and
    these are a slip of the finger away. */
export interface Found { songs: Song[]; albums: Album[]; artists: Artist[]; together: Artist[]; isClose?: boolean }

export class Library {
  readonly songs: readonly Song[]
  readonly albums: readonly Album[]
  readonly artists: readonly Artist[]
  private songAt = new Map<string, Song>()
  private albumAt = new Map<string, Album>()
  private artistAt = new Map<string, Artist>()
  private words: Words[]
  /** The same title by the same people, on other albums. */
  private twins = new Map<string, string[]>()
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
    }
    const person = (x: Person) => { let p = people.get(x.id); if (!p) people.set(x.id, p = { ...x, albums: [], songs: 0, all: [], guest: 0, made: [] }); return p }
    for (const a of this.albumAt.values()) {
      if (!a.songs.length) continue
      const own = peopleOf(a), ids = new Set(own.map((p) => p.id))
      for (const p of own) { const x = person(p); x.albums.push(a); x.all.push(...a.songs) }
      for (const s of a.songs) for (const p of peopleOf(s)) if (!ids.has(p.id)) { const x = person(p); x.all.push(s); x.guest++ }
    }
    for (const a of this.albumAt.values()) for (const s of a.songs) for (const m of s.makers ?? []) person(m).made.push(s)
    const same = new Map<string, string[]>()
    for (const s of this.songAt.values()) { const t = fold(s.title); if (!t) continue; const k = `${t}\n${peopleOf(s).map((p) => p.id).sort().join('\n')}`, l = same.get(k); if (l) l.push(s.id); else same.set(k, [s.id]) }
    for (const l of same.values()) if (l.length > 1) for (const id of l) this.twins.set(id, l)
    for (const p of people.values()) p.songs = p.all.length
    this.artists = [...people.values()].sort((a, b) => byName(a.name, b.name) || byId(a, b))
    for (const p of this.artists) { p.albums.sort((a, b) => a.year - b.year || byName(a.name, b.name) || byId(a, b)); this.artistAt.set(p.id, p) }
    // An album of two stands at the first of them.
    this.albums = this.artists.flatMap((p) => p.albums.filter((a) => peopleOf(a)[0]!.id === p.id))
    this.songs = [...this.songAt.values()].map((s) => [s, s.title] as const).sort((a, b) => byName(a[1], b[1]) || byId(a[0], b[0])).map((x) => x[0])
    this.words = this.songs.map((s) => ({ title: ' ' + fold(s.title), artist: ' ' + fold([s.artist, ...(s.names ?? [])].join(' ')), album: ' ' + fold(s.album) }))
  }

  song = (id: string) => this.songAt.get(id)
  album = (id: string) => this.albumAt.get(id)
  artist = (id: string) => this.artistAt.get(id)
  coverOf = (s: Song | undefined) => (s && this.albumAt.get(s.albumId)?.cover) || ''

  /** What fits out of a list, in its order. */
  fitting(songs: readonly Song[], query: string): Song[] { const hit = new Set(this.findSongs(query)); return songs.filter((s) => hit.has(s)) }
  /** A sleeve to show for somebody: from their newest album, else from a song they're on. */
  faceOf = (a: Artist) => [...a.albums].reverse().find((x) => x.cover)?.cover || [...a.all, ...a.made].map(this.coverOf).find(Boolean) || ''

  /** Each recording once, where it first stood. An album's version is taken before a single's. The lengths may differ by three seconds. */
  once(songs: readonly Song[]): Song[] {
    if (!this.twins.size) return [...songs]
    const here = new Set(songs.map((s) => s.id)), done = new Set<string>(), rank = (s: Song) => ((this.albumAt.get(s.albumId)?.songs.length ?? 0) <= 3 ? 1 : 0)
    return songs.flatMap((s) => {
      if (done.has(s.id)) return []
      done.add(s.id)
      const others = (this.twins.get(s.id) ?? []).filter((id) => id !== s.id && here.has(id)).map((id) => this.songAt.get(id)!).filter((x) => Math.abs(x.seconds - s.seconds) <= 3)
      for (const x of others) done.add(x.id)
      return [others.reduce((a, b) => (rank(b) < rank(a) ? b : a), s)]
    })
  }
  /** The other albums a song is on. */
  versions = (s: Song) => (this.twins.get(s.id) ?? []).filter((id) => id !== s.id).map((id) => this.songAt.get(id)!).filter((x) => Math.abs(x.seconds - s.seconds) <= 3)
  /** The songs on their own albums, the newest first, those on albums of others, and those they only produced. */
  shelves(a: Artist): { albums: Album[]; own: Song[]; elsewhere: Song[]; made: Song[] } {
    const mine = new Set(a.albums.map((x) => x.id)), isMine = (s: Song) => mine.has(s.albumId)
    const all = this.once([...[...a.albums].sort((x, y) => y.year - x.year).flatMap((x) => x.songs), ...a.all.filter((s) => !isMine(s))])
    // Long records first, then singles.
    const albums = [...a.albums].sort((x, y) => Number(x.songs.length <= 3) - Number(y.songs.length <= 3) || y.year - x.year)
    return { albums, own: all.filter(isMine), elsewhere: all.filter((s) => !isMine(s)), made: this.once(a.made) }
  }

  /** By the beginnings of words in title, artist and album, in any order. Hits in the title come first. */
  findSongs(query: string): Song[] {
    const q = fold(query), parts = partsOf(query)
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
    const q = fold(query), parts = partsOf(query)
    if (!parts.length) return { songs: [], albums: [], artists: [], together: [] }
    const named = this.artists.map((a, i) => ({ a, i, name: ' ' + fold(a.name) }))
    // The whole name first, then names that begin like that. Of two alike, the one with more songs.
    let artists = named.filter((x) => parts.every((p) => begins(x.name, p))).sort((x, y) => rankOf(x.name, q) - rankOf(y.name, q) || y.a.songs - x.a.songs || x.i - y.i).map((x) => x.a)
    // Albums with that title before those of an artist with that name.
    let albums = this.albums.flatMap((a, i) => {
      const name = ' ' + fold(a.name), by = ' ' + fold([a.artist, ...(a.names ?? [])].join(' '))
      let other = 0
      for (const p of parts) { if (begins(name, p)) continue; if (!begins(by, p)) return []; other++ }
      return [{ a, i, r: other === 0 ? rankOf(name, q) : other < parts.length ? 3 : 4 }]
    }).sort((x, y) => x.r - y.r || x.i - y.i).map((x) => x.a)
    let songs = this.findSongs(query)
    // One letter is in every second name. It's the beginning somebody means.
    if (q.length === 1 && q.charCodeAt(0) < 0x2e80) { artists = artists.filter((a) => fit(a.name, q) > 1); albums = albums.filter((a) => fit(a.name, q) > 1); songs = songs.filter((s) => fit(s.title, q) > 1) }
    if (!songs.length && !albums.length && !artists.length) return this.close(parts)
    return { songs, albums, artists, together: this.pair(parts, named.filter((x) => x.name !== ' ' + q)) }
  }
  private close(parts: string[]): Found {
    const known = new Map<string, boolean[]>()
    const fits = (folded: string) => {
      const left = new Set(parts.keys())
      for (const w of folded.split(' ')) { let r = known.get(w); if (!r) known.set(w, r = parts.map((p) => isNear(p, w))); for (const i of left) if (r[i]) left.delete(i); if (!left.size) return true }
      return false
    }
    if (!parts.some((p) => p.length > 3)) return { songs: [], albums: [], artists: [], together: [], isClose: true }
    const songs: Song[] = []
    for (let i = 0; i < this.words.length && songs.length < 8; i++) if (fits(this.words[i]!.title.trim())) songs.push(this.songs[i]!)
    return { artists: this.artists.filter((a) => fits(fold(a.name))).slice(0, 8), albums: this.albums.filter((a) => fits(fold(a.name))).slice(0, 8), songs, together: [], isClose: true }
  }

  /** "mar lan" can mean two people. Each word belongs to one of them, and both have to be on a song together. */
  private pair(parts: string[], named: { a: Artist; name: string }[]): Artist[] {
    if (parts.length < 2) return []
    const near = named.filter((x) => parts.some((p) => begins(x.name, p))).sort((x, y) => y.a.songs - x.a.songs).slice(0, 40)
    let best = { n: 0, pair: [] as Artist[] }
    near.forEach((x, i) => {
      const left = parts.filter((p) => !begins(x.name, p))
      if (!left.length || left.length === parts.length) return
      for (const y of near.slice(i + 1)) if (left.every((p) => begins(y.name, p))) { const n = this.together([x.a.id, y.a.id]).length; if (n > best.n) best = { n, pair: [x.a, y.a] } }
    })
    return best.pair
  }

  /** The songs all of them are on. */
  together(ids: string[]): Song[] {
    const all = ids.map((id) => this.artistAt.get(id))
    if (ids.length < 2 || all.some((a) => !a)) return []
    return this.once(all.reduce((a, b) => (b!.songs < a!.songs ? b : a))!.all.filter((s) => { const here = new Set(peopleOf(s).map((p) => p.id)); return ids.every((id) => here.has(id)) }))
  }
  /** Who's on songs with this artist, those with the most songs first. */
  companions(id: string): { artist: Artist; count: number }[] {
    const n = new Map<string, number>()
    for (const s of this.once(this.artistAt.get(id)?.all ?? [])) { const here = peopleOf(s); if (here.some((p) => p.id === id)) for (const p of here) if (p.id !== id) n.set(p.id, (n.get(p.id) ?? 0) + 1) }
    return [...n].map(([k, count]) => ({ artist: this.artistAt.get(k)!, count })).sort((a, b) => b.count - a.count || byName(a.artist.name, b.artist.name) || byId(a.artist, b.artist))
  }
}
