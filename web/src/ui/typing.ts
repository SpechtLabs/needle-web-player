// The line songs are typed into. There's one on every playlist, on the queue and in search, and only one at a time.
import { computed, effect, signal } from '@preact/signals'
import { fit, type Album, type Artist, type Song } from '../library.ts'
import { addToList, addToQueue, albumSource, canAdd, library, list, lists, listSource, message, playNext, playNow, put, songsOf, theirs, type List } from '../model.ts'
import { count } from '../say.ts'
import { at, open, pageKey, showsPlayer } from '../route.ts'
import { recall, remember } from '../store.ts'

export type Verb = 'add' | 'next' | 'queue' | 'play'
export const text = signal('')
export const searchText = signal('')
export const cursor = signal(0)
export const picked = signal<ReadonlySet<string>>(new Set())
/** The line has the keyboard. */
export const isTyping = signal(false)
/** Nothing typed since the last command, so undo means that command and not the text. */
export let isSettled = false
/** Songs that go into the playlist that's being named. */
export const forNew = signal<readonly string[]>([])

export const lineOf = computed<'list' | 'queue' | 'search' | null>(() => {
  const { page, id } = at.value
  if (page === 'playlist') { const l = list(id); return l && canAdd(l) ? 'list' : null }
  return page === 'queue' ? 'queue' : page === 'search' ? 'search' : null
})
/** What just happened is said where somebody types. Otherwise it's said at the foot of the page. */
export const saysInLine = computed(() => (lineOf.value !== null || (at.value.page === 'describe' && at.value.id !== '')) && !showsPlayer.value && (isTyping.value || lineOf.value !== 'search'))
export const primary = computed<Verb>(() => (lineOf.value === 'list' ? 'add' : lineOf.value === 'queue' ? 'queue' : 'play'))
const typed = computed(() => (lineOf.value === 'search' ? searchText.value : text.value))
export const isSearching = computed(() => lineOf.value !== null && typed.value.trim() !== '')
/** One thing in the results of a search: a song, or a place with songs in it. */
export type Hit = { key: string } & ({ kind: 'song'; song: Song } | { kind: 'artist'; artist: Artist } | { kind: 'album'; album: Album } | { kind: 'list'; list: List } | { kind: 'together'; artists: Artist[] })
const results = computed<{ rows: (string | Hit)[]; isClose: boolean }>(() => {
  const q = searchText.value
  if (lineOf.value !== 'search' || !q.trim()) return { rows: [], isClose: false }
  const f = library.value.find(q), named = [...lists.value, ...theirs.value].map((l) => ({ l, n: fit(l.name, q) })).filter((x) => x.n).sort((a, b) => b.n - a.n)
  const songs = f.songs.map((song): Hit => ({ key: song.id, kind: 'song', song })), artists = f.artists.map((artist): Hit => ({ key: `artist-${artist.id}`, kind: 'artist', artist })), albums = f.albums.map((album): Hit => ({ key: `album-${album.id}`, kind: 'album', album })), playlists = named.map(({ l }): Hit => ({ key: `list-${l.id}`, kind: 'list', list: l }))
  if (f.isClose && !playlists.length) { const near = [...songs.slice(0, 5), ...artists.slice(0, 3), ...albums.slice(0, 3)]; return { rows: near.length ? ['Close to it', ...near] : [], isClose: true } }
  if (f.isClose) return { rows: playlists, isClose: false }
  // The best of each kind. Of two that fit equally well, this order decides.
  const best = [songs[0], artists[0], albums[0], playlists[0]].flatMap((h) => { const n = h ? (h.kind === 'artist' ? Math.max(1, fit(nameOf(h), q)) : fit(nameOf(h), q)) : 0; return h && n ? [{ h, n }] : [] }).sort((a, b) => b.n - a.n).map((x) => x.h)
  if (f.together.length) best.unshift({ key: `together-${f.together.map((a) => a.id).join('-')}`, kind: 'together', artists: f.together })
  const top = new Set(best.map((h) => h.key)), part = (name: string, all: Hit[]) => { const rest = all.filter((h) => !top.has(h.key)); return rest.length ? [best.length ? `More ${name}` : name[0]!.toUpperCase() + name.slice(1), ...rest] : [] }
  // An artist's two hundred songs would push their albums out of sight, so only a few stand before the other kinds.
  const more = songs.filter((h) => !top.has(h.key)), few = more.length <= 10 || [...artists, ...albums, ...playlists].every((h) => top.has(h.key)) ? more.length : 8
  return { rows: [...best, ...part('songs', more.slice(0, few)), ...part('artists', artists), ...part('albums', albums), ...part('playlists', playlists), ...(more.length > few ? ['All other songs', ...more.slice(few)] : [])], isClose: false }
})
export const hitRows = computed(() => results.value.rows)
export const hitsClose = computed(() => results.value.isClose)
export const hits = computed<Hit[]>(() => hitRows.value.filter((h): h is Hit => typeof h !== 'string'))
export const nameOf = (h: Hit): string => (h.kind === 'song' ? h.song.title : h.kind === 'artist' ? h.artist.name : h.kind === 'album' ? h.album.name : h.kind === 'list' ? h.list.name : h.artists.map((a) => a.name).join(' & '))
export function songsOfHit(h: Hit): Song[] {
  const lib = library.value
  if (h.kind === 'artist') { const s = lib.shelves(h.artist); return s.own.length + s.elsewhere.length ? [...s.own, ...s.elsewhere] : s.made }
  return h.kind === 'song' ? [h.song] : h.kind === 'album' ? h.album.songs : h.kind === 'list' ? songsOf(h.list) : lib.together(h.artists.map((a) => a.id))
}
/** The line under the name, with what it is. */
export function aboutHit(h: Hit): string {
  if (h.kind === 'song') return `${h.song.artist} · ${h.song.album}`
  if (h.kind === 'album') return ['Album', h.album.artist, h.album.year || ''].filter(Boolean).join(' · ')
  return `${h.kind === 'artist' ? (h.artist.all.length ? 'Artist' : 'Producer') : h.kind === 'list' ? 'Playlist' : 'Together'} · ${count(songsOfHit(h).length, 'song')}`
}
/** The artists, albums and playlists somebody opened from a search, the last one first. */
export const foundLately = signal<readonly string[]>(recall('foundLately', []))
const keepFound = (k: readonly string[]) => { foundLately.value = k; remember('foundLately', k) }
export const forgetFound = () => keepFound([])
export function hitOf(key: string): Hit | undefined {
  const at = key.indexOf('-'), id = key.slice(at + 1), artist = key.startsWith('artist-') && library.value.artist(id), album = key.startsWith('album-') && library.value.album(id), l = key.startsWith('list-') && list(id)
  return artist ? { key, kind: 'artist', artist } : album ? { key, kind: 'album', album } : l ? { key, kind: 'list', list: l } : undefined
}
export function openHit(h: Hit, verb?: Verb) {
  const songs = songsOfHit(h), ids = songs.map((s) => s.id)
  if (verb === 'next') { playNext(ids); return }
  if (verb === 'queue') { addToQueue(ids); return }
  if (verb === 'play') { put(h.kind === 'artist' ? { kind: 'artist', id: h.artist.id, title: h.artist.name } : h.kind === 'album' ? albumSource(h.album) : h.kind === 'list' ? listSource(h.list) : { kind: 'songs', id: ['together', ...(h.kind === 'together' ? h.artists.map((a) => a.id).sort() : [])].join('\n'), title: nameOf(h) }, ids); return }
  if (h.kind !== 'song' && h.kind !== 'together') keepFound([h.key, ...foundLately.peek().filter((k) => k !== h.key)].slice(0, 8))
  if (h.kind === 'artist') open('artist', h.artist.id); else if (h.kind === 'album') open('album', h.album.id); else if (h.kind === 'list') open('playlist', h.list.id); else if (h.kind === 'together') open('together', h.artists.map((a) => a.id).join(','))
}
export const found = computed<Song[]>(() => (!isSearching.value ? [] : lineOf.value === 'search' ? hits.value.flatMap((h) => (h.kind === 'song' ? [h.song] : [])) : library.value.findSongs(typed.value)))
export const current = () => typed.value

export function type(t: string) { isSettled = false; if (lineOf.value === 'search') searchText.value = t; else text.value = t; cursor.value = 0; picked.value = new Set(); if (message.value) message.value = null }

export function step(by: number, extend: boolean) {
  const all: readonly { id: string }[] = lineOf.value === 'search' ? hits.value.map((h) => ({ id: h.kind === 'song' ? h.song.id : '' })) : found.value
  if (!all.length) return
  const from = Math.min(cursor.value, all.length - 1), to = Math.max(0, Math.min(all.length - 1, from + by))
  if (extend) picked.value = new Set([...(picked.value.size ? picked.value : [all[from]!.id]), all[to]!.id].filter(Boolean))
  else if (picked.value.size) picked.value = new Set()
  cursor.value = to
}
export const chosen = (s: Song) => (picked.value.size > 1 && picked.value.has(s.id) ? found.value.filter((x) => picked.value.has(x.id)) : [s])

export function perform(verb: Verb, songs: readonly Song[]) {
  const ids = songs.map((s) => s.id)
  if (!ids.length) return
  isSettled = true
  if (verb === 'add') addToList(at.value.id, ids)
  else if (verb === 'next') playNext(ids)
  else if (verb === 'queue') addToQueue(ids)
  else playNow(ids[0]!)
}
/** Return does what the line is for, then goes on to the next hit. */
export function enter(asked?: Verb) {
  const verb = asked ?? primary.value
  const hit = lineOf.value === 'search' ? hits.value[cursor.value] : undefined
  if (hit && hit.kind !== 'song') { openHit(hit, asked); return }
  const s = hit ? hit.song : found.value[cursor.value]
  if (!s) return
  const songs = chosen(s)
  perform(verb, songs)
  if (songs.length > 1) picked.value = new Set(); else if (verb !== 'play') step(1, false)
}
/** Gives back one thing at a time. False when there's nothing left. */
export function escape(): boolean {
  if (picked.value.size) { picked.value = new Set(); return true }
  if (typed.value) { type(''); return true }
  return false
}
export const focusLine = () => { const i = document.querySelector<HTMLInputElement>('.line input, .line textarea') ?? document.querySelector<HTMLInputElement>('.finder input'); i?.focus(); return !!i }

/** The line of the page that comes next takes the keyboard as soon as it's there. */
let isWanted = false
export const wantLine = () => { isWanted = true }
export const takesKeyboard = () => { const w = isWanted; isWanted = false; return w || lineOf.peek() === 'search' }

export function beginList(songs: readonly string[] = []) { forNew.value = songs; open('new') }

// A new page has a new line.
let before = ''
effect(() => { const k = pageKey.value; if (k !== before) { before = k; text.value = ''; cursor.value = 0; picked.value = new Set(); isSettled = false } })
