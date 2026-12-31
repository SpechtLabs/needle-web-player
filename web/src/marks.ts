// Hearts, ratings and plays: what the server has, and what was changed here and still has to get there.

/** Song ids with the time they got their heart. */
export type Stars = Record<string, number>
export interface Hearts { stars: Stars; given: Stars; taken: string[] }
export const noHearts: Hearts = { stars: {}, given: {}, taken: [] }

export const isLoved = (h: Hearts, id: string) => id in h.given || (id in h.stars && !h.taken.includes(id))
/** The last one given comes first. */
export function lovedIds(h: Hearts): string[] {
  const all: Stars = { ...h.stars }
  for (const id of h.taken) delete all[id]
  for (const [id, at] of Object.entries(h.given)) all[id] = Math.max(at, all[id] ?? 0)
  return Object.entries(all).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1)).map((x) => x[0])
}
const without = (s: Stars, ids: Iterable<string>) => { const o = { ...s }; for (const id of ids) delete o[id]; return o }

export function setHeart(h: Hearts, on: boolean, id: string, now: number): Hearts {
  if (on === isLoved(h, id)) return h
  // Also noted when it looks needless: an answer may have got lost, and then the server has something else than we think.
  return on ? { ...h, taken: h.taken.filter((x) => x !== id), given: { ...h.given, [id]: now } } : { ...h, given: without(h.given, [id]), taken: [...h.taken, id] }
}
/** What the server has now. Changes it already knows are done. */
export const settleHearts = (h: Hearts, now: Stars): Hearts => ({ stars: now, taken: h.taken.filter((id) => id in now), given: Object.fromEntries(Object.entries(h.given).filter(([id]) => !(id in now))) })
/** The server took it. Somebody may have changed their mind while it was on its way; that stays to be sent. */
export function sentHearts(h: Hearts, on: boolean, ids: readonly string[], before: Hearts): Hearts {
  if (on) return { ...h, stars: { ...h.stars, ...Object.fromEntries(ids.map((id) => [id, before.given[id] ?? 0])) }, given: without(h.given, ids.filter((id) => h.given[id] === before.given[id])) }
  return { ...h, stars: without(h.stars, ids), taken: h.taken.filter((id) => !ids.includes(id) || id in h.given) }
}
/** The server doesn't know this song any more. */
export const dropHeart = (h: Hearts, id: string): Hearts => ({ stars: without(h.stars, [id]), given: without(h.given, [id]), taken: h.taken.filter((x) => x !== id) })
export const sameHearts = (a: Hearts, b: Hearts) => a === b || JSON.stringify([a.given, a.taken, Object.entries(a.stars).sort()]) === JSON.stringify([b.given, b.taken, Object.entries(b.stars).sort()])

/** A play on its way to the server. `sent` means it went out once without an answer, so the server may have counted it. */
export interface Waiting { song: string; at: number; sent?: boolean }

// MARK: what was heard in this browser

export interface Play { song: string; album: string; at: number; whole: boolean }
export interface History {
  /** Oldest first. */
  plays: Play[]
  /** Songs somebody left soon after they began. */
  skips: Play[]
  /** From here on the server counts these plays too. */
  since: number
}
export const noHistory: History = { plays: [], skips: [], since: 0 }
// Ten thousand plays are a few years.
export const addPlay = (h: History, p: Play): History => ({ ...h, plays: [...h.plays, p].slice(-10000), since: h.since || p.at })
export const addSkip = (h: History, p: Play): History => ({ ...h, skips: [...h.skips, p].slice(-2000) })
/** It was heard to the end after all. */
export const wasWhole = (h: History, at: number): History => ({ ...h, plays: h.plays.map((p) => (p.at === at ? { ...p, whole: true } : p)) })
/** Every album once, the last one heard first. */
export function recentAlbums(h: History, n: number): string[] {
  const out = new Set<string>()
  for (let i = h.plays.length - 1; i >= 0 && out.size < n; i--) out.add(h.plays[i]!.album)
  return [...out]
}
/** How long a song has to be heard until it counts as played, in seconds. */
export const enough = (seconds: number) => Math.min(240, seconds / 2)
