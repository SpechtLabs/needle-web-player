// The queue, always in this order: the song that plays, the songs added by hand, the rest of what was put on.
// Every change makes a new value, so undo keeps the old one.

export interface Source { kind: 'playlist' | 'album' | 'artist' | 'songs'; id: string; title: string }
export interface Entry {
  key: number
  song: string
  /** Added by hand, as opposed to belonging to the source. */
  added: boolean
  /** Its place in the source, to take shuffling back. */
  order: number
}
export interface Queue {
  readonly source: Source | null
  readonly shuffled: boolean
  /** Songs that were played, for going back. */
  readonly played: readonly Entry[]
  readonly current: Entry | null
  readonly added: readonly Entry[]
  readonly rest: readonly Entry[]
}

export const empty: Queue = { source: null, shuffled: false, played: [], current: null, added: [], rest: [] }

let lastKey = 0
export const newKey = () => ++lastKey
const entry = (song: string, added: boolean, order = 0): Entry => ({ key: newKey(), song, added, order })

export function shuffled<T>(list: readonly T[], random = Math.random): T[] {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!] }
  return a
}

export const upcoming = (q: Queue): readonly Entry[] => (q.rest.length ? (q.added.length ? [...q.added, ...q.rest] : q.rest) : q.added)
export const next = (q: Queue): Entry | undefined => q.added[0] ?? q.rest[0]

/** Puts something on, from one of its songs. What was added by hand stays and comes first. */
export function put(q: Queue, source: Source, songs: readonly string[], at = 0): Queue {
  const all = songs.map((s, i) => entry(s, false, i)), current = all[at]
  if (!current) return q
  return { source, shuffled: false, played: all.slice(0, at), current, added: q.added, rest: all.slice(at + 1) }
}

export function putShuffled(q: Queue, source: Source, songs: readonly string[], random = Math.random): Queue {
  const all = shuffled(songs.map((s, i) => entry(s, false, i)), random), current = all[0]
  if (!current) return q
  return { source, shuffled: true, played: [], current, added: q.added, rest: all.slice(1) }
}

/** Mixes what's left of the source, or puts it back in order. */
export function setShuffled(q: Queue, on: boolean, random = Math.random): Queue {
  if (on === q.shuffled) return q
  return { ...q, shuffled: on, rest: on ? shuffled(q.rest, random) : [...q.rest].sort((a, b) => a.order - b.order) }
}

/** Plays one song now. The queue and the source wait behind it, as they were. */
export function playNow(q: Queue, song: string): Queue {
  return { ...q, played: q.current ? [...q.played, q.current] : q.played, current: entry(song, true) }
}

export const playNext = (q: Queue, songs: readonly string[]): Queue => add(q, songs, 0)
export const addToQueue = (q: Queue, songs: readonly string[], at = q.added.length): Queue => add(q, songs, at)
function add(q: Queue, songs: readonly string[], at: number): Queue {
  const added = [...q.added.slice(0, at), ...songs.map((s) => entry(s, true)), ...q.added.slice(at)]
  return q.current ? { ...q, added } : { ...q, current: added.shift() ?? null, added }
}

export function remove(q: Queue, keys: ReadonlySet<number>): Queue {
  const stays = (e: Entry) => !keys.has(e.key)
  return { ...q, added: q.added.filter(stays), rest: q.rest.filter(stays) }
}
export const clearAdded = (q: Queue): Queue => ({ ...q, added: [] })

/** Moves upcoming songs to a place in one of the two groups, counted before the move. Where they land is where they belong. */
export function move(q: Queue, keys: readonly number[], to: 'added' | 'rest', index: number): Queue {
  const wanted = new Set(keys)
  const moved = upcoming(q).filter((e) => wanted.has(e.key)).map((e) => ({ ...e, added: to === 'added' }))
  if (!moved.length) return q
  const group = q[to], stays = (e: Entry) => !wanted.has(e.key)
  const into = [...group.slice(0, index).filter(stays), ...moved, ...group.slice(index).filter(stays)]
  return to === 'added' ? { ...q, added: into, rest: q.rest.filter(stays) } : { ...q, rest: into, added: q.added.filter(stays) }
}

/** Makes a song the current one, wherever it is. */
export function go(q: Queue, key: number): Queue {
  const now = q.current
  if (!now || now.key === key) return q
  let i = q.added.findIndex((e) => e.key === key)
  if (i >= 0) return { ...q, played: [...q.played, now], current: q.added[i]!, added: q.added.toSpliced(i, 1) }
  i = q.rest.findIndex((e) => e.key === key)
  // In the rest it skips what lies before, and leaves the added songs alone.
  if (i >= 0) return { ...q, played: [...q.played, now, ...q.rest.slice(0, i)], current: q.rest[i]!, rest: q.rest.slice(i + 1) }
  i = q.played.findIndex((e) => e.key === key)
  if (i < 0) return q
  const back = [...q.played.slice(i + 1), now]
  return { ...q, played: q.played.slice(0, i), current: q.played[i]!, added: [...back.filter((e) => e.added), ...q.added], rest: [...back.filter((e) => !e.added), ...q.rest] }
}
export function forward(q: Queue): Queue { const n = next(q); return n ? go(q, n.key) : q }
export function back(q: Queue): Queue { const p = q.played.at(-1); return p ? go(q, p.key) : q }

/** With repeat on and nothing left, what was put on begins again. Songs added by hand were meant once. */
export function startOver(q: Queue): Queue {
  if (!q.current || next(q)) return q
  const all = [...q.played, q.current].filter((e) => !e.added)
  if (!all.length) return q
  return { ...q, played: [], current: all[0]!, rest: all.slice(1) }
}

/** What was put on has changed meanwhile, as a playlist that's still being written does. The song that plays goes on. */
export function follow(q: Queue, songs: readonly string[], random = Math.random): Queue {
  const at = (e: Entry | null) => (e && !e.added ? songs.indexOf(e.song) : -1)
  const here = at(q.current) >= 0 ? at(q.current) : Math.max(-1, ...q.played.map(at))
  const was = new Map(q.rest.map((e) => [e.song, e])), done = new Set([...q.played, ...(q.current ? [q.current] : [])].filter((e) => !e.added).map((e) => e.song))
  const all = songs.flatMap((s, i) => ((q.shuffled ? done.has(s) : i <= here) ? [] : [{ ...(was.get(s) ?? entry(s, false)), order: i }]))
  if (!q.shuffled) return { ...q, rest: all }
  // What was shuffled stays in its order, and what's new comes in anywhere.
  const now = new Map(all.map((e) => [e.key, e])), rest = q.rest.flatMap((e) => now.get(e.key) ?? [])
  for (const e of all) if (!was.has(e.song)) rest.splice(Math.floor(random() * (rest.length + 1)), 0, e)
  return { ...q, rest }
}

/** Takes back a change to what comes next. The song that plays by now goes on, and what was played since doesn't return. */
export function bringBack(q: Queue, old: Queue): Queue {
  if (!q.current) return old
  const gone = new Set([...q.played, q.current].map((e) => e.key))
  const stays = (e: Entry) => !gone.has(e.key)
  return { ...q, source: old.source, shuffled: old.shuffled, added: old.added.filter(stays), rest: old.rest.filter(stays) }
}

type Saved = [song: string, added: 0 | 1, order: number][]
export interface SavedQueue { source: Source | null; shuffled: boolean; played: Saved; current: Saved; added: Saved; rest: Saved }
export function save(q: Queue): SavedQueue {
  const s = (l: readonly Entry[]): Saved => l.map((e) => [e.song, e.added ? 1 : 0, e.order])
  return { source: q.source, shuffled: q.shuffled, played: s(q.played), current: s(q.current ? [q.current] : []), added: s(q.added), rest: s(q.rest) }
}
/** Songs that left the library since are left out. */
export function load(s: SavedQueue, knows: (song: string) => boolean): Queue {
  const l = (x: Saved) => x.filter(([id]) => knows(id)).map(([id, a, o]) => entry(id, !!a, o))
  const q: Queue = { source: s.source, shuffled: s.shuffled, played: l(s.played), current: l(s.current)[0] ?? null, added: l(s.added), rest: l(s.rest) }
  if (q.current) return q
  const n = next(q)
  return n ? { ...q, current: n, added: q.added.filter((e) => e !== n), rest: q.rest.filter((e) => e !== n) } : empty
}
