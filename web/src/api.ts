// The calls this page makes. Somebody else adds who's asking, so no token ever stands in an address here.
import { signal } from '@preact/signals'
import type { Album, Song } from './library.ts'
import { md5 } from './md5.ts'
import { complete, goStraight, isStraight, rest } from './rest.ts'

export class ApiError extends Error {
  kind: 'signedOut' | 'offline' | 'refused' | 'gone'
  constructor(kind: ApiError['kind'], message: string) { super(message); this.kind = kind }
}
type Params = Record<string, string | number | readonly string[] | readonly number[]>

function form(p: Params): URLSearchParams {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(p)) for (const x of Array.isArray(v) ? v : [v]) q.append(k, String(x))
  return q
}

let wasIntroduced = false
async function call<T>(name: string, params: Params = {}, write = false): Promise<T> {
  let r: Response
  try {
    r = await fetch(write ? `rest/${name}` : rest(name, form(params)), write ? { method: 'POST', body: complete(form(params)), headers: { 'X-Needle': '1' } } : {})
  } catch { throw new ApiError('offline', "The server can't be reached.") }
  if (r.status === 401) throw new ApiError('signedOut', 'Signed out')
  if (!r.ok) throw new ApiError(r.status >= 500 ? 'offline' : 'refused', "The server can't be reached.")
  const body = (await r.json())['subsonic-response']
  if (body?.status === 'ok') return body as T
  const code = body?.error?.code
  if (code === 40 && isStraight() && !wasIntroduced) {
    // Navidrome makes an account for a new name when its own page is opened, and only then.
    wasIntroduced = true
    await fetch('app/').catch(() => undefined)
    return call(name, params, write)
  }
  throw new ApiError(code === 40 ? 'signedOut' : code === 70 ? 'gone' : 'refused', body?.error?.message ?? 'The server gave no answer.')
}

// MARK: session

/** The server has an AI gateway that works right now. Without one, nothing about describing playlists shows. */
export const canCompose = signal(false)

export async function whoAmI(): Promise<string | null> {
  const r = await fetch('session')
  if (!r.ok) throw new ApiError('offline', "The server can't be reached.")
  const a: { user?: string; straight?: boolean; compose?: boolean } = await r.json()
  canCompose.value = a.compose === true
  goStraight(a.straight === true)
  return a.user || null
}
/** The password is turned into a token here and goes no further. */
export async function signIn(user: string, password: string): Promise<void> {
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const s = Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => letters[b % 36]).join('')
  let r: Response
  try { r = await fetch('session', { method: 'POST', headers: { 'X-Needle': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ u: user, t: md5(password + s), s }) }) } catch { throw new ApiError('offline', "This page's own server can't be reached.") }
  if (r.ok) return
  if (r.status === 401) throw new ApiError('signedOut', "That name and password don't fit.")
  throw new ApiError('refused', r.status === 502 ? "Navidrome doesn't answer. Check NAVIDROME_URL and that it's running." : 'The server refused the sign-in.')
}
export const signOut = () => fetch('session', { method: 'DELETE', headers: { 'X-Needle': '1' } })

// MARK: library

type Raw = Record<string, unknown>
const text = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

const names = (v: unknown, key: string) => (Array.isArray(v) ? (v as Raw[]).map((x) => text(x?.[key])).filter(Boolean) : [])
/** Everybody on it, if it's more than one. */
function linked(r: Raw): { people?: string[]; names?: string[] } {
  const all = new Map((Array.isArray(r.artists) ? (r.artists as Raw[]) : []).filter((x) => text(x?.id) && text(x.name)).map((x) => [text(x.id), text(x.name)]))
  return all.size > 1 ? { people: [...all.keys()], names: [...all.values()] } : {}
}
/** Who produced it, without those who are on it. */
function makers(r: Raw): Pick<Song, 'makers'> {
  type One = NonNullable<Song['makers']>[number]
  const on = new Set([text(r.artistId), ...(Array.isArray(r.artists) ? (r.artists as Raw[]).map((x) => text(x?.id)) : [])]), all = new Map<string, One>()
  for (const c of Array.isArray(r.contributors) ? (r.contributors as Raw[]) : []) { const a = c?.artist as Raw | undefined, id = text(a?.id), name = text(a?.name); if (text(c?.role).toLowerCase() === 'producer' && id && name && !on.has(id)) all.set(id, { id, name }) }
  return all.size ? { makers: [...all.values()] } : {}
}
function more(r: Raw): Partial<Song> {
  const genres = names(r.genres, 'name'), g = genres.length ? genres : text(r.genre) ? [text(r.genre)] : []
  const moods = Array.isArray(r.moods) ? r.moods.map(text).filter(Boolean) : []
  return { ...(g.length ? { genres: g } : {}), ...(moods.length ? { moods } : {}), ...(num(r.bpm) ? { bpm: num(r.bpm) } : {}), ...linked(r), ...makers(r), ...(num(r.playCount) ? { plays: num(r.playCount) } : {}), ...(num(r.userRating) ? { rating: num(r.userRating) } : {}) }
}
const toSong = (r: Raw): Song => ({
  id: text(r.id), title: text(r.title) || 'Untitled', artist: text(r.displayArtist) || text(r.artist) || 'Unknown artist', artistId: text(r.artistId), album: text(r.album), albumId: text(r.albumId),
  track: num(r.track), disc: num(r.discNumber) || 1, year: num(r.year), seconds: num(r.duration),
  suffix: text(r.suffix).toLowerCase(), type: text(r.contentType), kbps: num(r.bitRate), hertz: num(r.samplingRate), bits: num(r.bitDepth), bytes: num(r.size), ...more(r),
})
export type PlainAlbum = Omit<Album, 'songs' | 'seconds'>
const toAlbum = (r: Raw): PlainAlbum => ({
  id: text(r.id), name: text(r.name) || 'Untitled', artist: text(r.displayArtist) || text(r.artist) || 'Unknown artist', artistId: text(r.artistId), cover: text(r.coverArt), year: num(r.year), created: text(r.created), ...linked(r),
})

/** Pages of a list, four at a time, until one isn't full. */
async function pages<T>(size: number, page: (offset: number) => Promise<T[]>, progress?: (n: number) => void): Promise<T[]> {
  const all: T[] = []
  for (let at = 0; ; at += size * 4) {
    const some = await Promise.all([0, 1, 2, 3].map((i) => (at === 0 && i > 0 ? Promise.resolve(null) : page(at + i * size))))
    for (const p of some) if (p) all.push(...p)
    progress?.(all.length)
    // The first page alone answers most libraries' question whether there's more.
    if (at === 0) { if (some[0]!.length < size) return all; at = size - size * 4; continue }
    if (some.some((p) => p!.length < size)) return all
  }
}

export async function lastScan(): Promise<string> {
  const r = await call<{ scanStatus?: { lastScan?: string; count?: number } }>('getScanStatus')
  return `${r.scanStatus?.lastScan ?? ''} ${r.scanStatus?.count ?? ''}`
}
export async function library(progress: (songs: number) => void): Promise<{ songs: Song[]; albums: PlainAlbum[] }> {
  const [songs, albums] = await Promise.all([
    pages(500, async (o) => (await call<{ searchResult3?: { song?: Raw[] } }>('search3', { query: '', songCount: 500, songOffset: o, albumCount: 0, artistCount: 0 })).searchResult3?.song?.map(toSong) ?? [], progress),
    pages(500, async (o) => (await call<{ albumList2?: { album?: Raw[] } }>('getAlbumList2', { type: 'alphabeticalByName', size: 500, offset: o })).albumList2?.album?.map(toAlbum) ?? []),
  ])
  return { songs, albums }
}

// MARK: playlists

export interface ServerList { id: string; name: string; comment: string; changed: string; count: number; readOnly: boolean }
export interface Version { id: string; name: string; comment: string; songs: string[]; changed: string }
/** Navidrome lists what others share, and everybody's playlists to an admin. */
const isMine = (r: Raw, user: string) => text(r.owner) === '' || text(r.owner).toLowerCase() === user.toLowerCase()

export async function playlists(user: string): Promise<{ mine: ServerList[]; others: Set<string> }> {
  const r = await call<{ playlists?: { playlist?: Raw[] } }>('getPlaylists')
  const all = r.playlists?.playlist ?? []
  const mine = all.filter((p) => isMine(p, user)).map((p) => ({ id: text(p.id), name: text(p.name), comment: text(p.comment), changed: text(p.changed), count: num(p.songCount), readOnly: p.readonly === true }))
  return { mine, others: new Set(all.filter((p) => !isMine(p, user)).map((p) => text(p.id))) }
}
const version = (p: Raw): Version => ({ id: text(p.id), name: text(p.name), comment: text(p.comment), changed: text(p.changed), songs: ((p.entry as Raw[] | undefined) ?? []).map((e) => text(e.id)) })
export const playlist = async (id: string) => version((await call<{ playlist: Raw }>('getPlaylist', { id })).playlist)
export const createPlaylist = async (name: string, songs: readonly string[]) => version((await call<{ playlist: Raw }>('createPlaylist', { name, songId: songs }, true)).playlist)
export const replacePlaylist = (id: string, songs: readonly string[]) => call('createPlaylist', { playlistId: id, songId: songs }, true)
export const updatePlaylist = (id: string, change: { name?: string; comment?: string; add?: readonly string[]; remove?: readonly number[] }) =>
  call('updatePlaylist', { playlistId: id, ...(change.name === undefined ? {} : { name: change.name }), ...(change.comment === undefined ? {} : { comment: change.comment }), songIdToAdd: change.add ?? [], songIndexToRemove: change.remove ?? [] }, true)
export const deletePlaylist = (id: string) => call('deletePlaylist', { id }, true)

// MARK: sharing

export interface Person { user: string; name: string }
export type Role = 'listen' | 'add'
export interface Shares {
  canShare: boolean; people: Person[]
  mine: { playlist: string; with: (Person & { role: Role; added: number })[]; by: { song: string; by: string }[] }[]
  /** `by` has a user for each song, and an empty one is the owner. `fresh` are places. */
  theirs: { playlist: string; owner: Person; role: Role; name: string; comment: string; changed: string; songs: string[]; by: string[]; fresh: number[] }[]
}
export const noShares: Shares = { canShare: false, people: [], mine: [], theirs: [] }
export type ShareWish = { playlist: string } & ({ do: 'share'; with: string; role: Role } | { do: 'stop'; with: string } | { do: 'leave' | 'seen' } | { do: 'add'; songs: readonly string[] } | { do: 'remove'; songs: readonly string[]; index: number })
/** Asks the page's own server, which answers with everything as it is then. One that can't share says so with "gone". */
export async function shares(): Promise<Shares>
/** Null if it was done and the server can't say right now how things are. */
export async function shares(wish: ShareWish): Promise<Shares | null>
export async function shares(wish?: ShareWish): Promise<Shares | null> {
  let r: Response
  try { r = await fetch('shares', wish ? { method: 'POST', headers: { 'X-Needle': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(wish), signal: AbortSignal.timeout(45000) } : { signal: AbortSignal.timeout(15000) }) } catch { throw new ApiError('offline', "The server can't be reached.") }
  if (r.status === 202) return null
  if (r.ok && r.headers.get('Content-Type')?.includes('json')) return r.json()
  throw new ApiError(r.ok || r.status === 404 ? 'gone' : r.status === 401 ? 'signedOut' : r.status >= 500 ? 'offline' : 'refused', "The server didn't do it.")
}

// MARK: hearts, ratings, plays

export async function starred(): Promise<Record<string, number>> {
  const r = await call<{ starred2?: { song?: Raw[] } }>('getStarred2')
  return Object.fromEntries((r.starred2?.song ?? []).map((s) => [text(s.id), Date.parse(text(s.starred)) || 0]))
}
/** Songs that sound like another one, the closest first. Empty if the server hasn't analysed it. */
export async function soundsLike(id: string): Promise<string[]> {
  const r = await call<{ sonicMatch?: { entry?: Raw }[] }>('getSonicSimilarTracks', { id, count: 30 })
  return (r.sonicMatch ?? []).map((m) => text(m.entry?.id)).filter(Boolean)
}
export const star = (on: boolean, ids: readonly string[]) => call(on ? 'star' : 'unstar', { id: ids }, true)
/** Only those that have one. */
export async function artistRatings(): Promise<Record<string, number>> {
  const r = await call<{ artists?: { index?: { artist?: Raw[] }[] } }>('getArtists')
  return Object.fromEntries((r.artists?.index ?? []).flatMap((i) => i.artist ?? []).filter((a) => num(a.userRating)).map((a) => [text(a.id), num(a.userRating)]))
}
/** A song or an artist. */
export const rate = (id: string, rating: number) => call('setRating', { id, rating }, true)
export const scrobble = (id: string, time: number) => call('scrobble', { id, time }, true)
/** When the server counted a play of this song last. */
export const lastPlayed = async (id: string) => Date.parse(text((await call<{ song: Raw }>('getSong', { id })).song.played)) || 0

export const coverAddress = (id: string, size: number) => rest('getCoverArt', form({ id, size }))
