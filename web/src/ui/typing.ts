// The line songs are typed into. There's one on every playlist, on the queue and in search, and only one at a time.
import { computed, effect, signal } from '@preact/signals'
import type { Song } from '../library.ts'
import { addToList, addToQueue, canAdd, library, list, message, playNext, playNow } from '../model.ts'
import { at, open, pageKey, showsPlayer } from '../route.ts'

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
export const found = computed<Song[]>(() => (isSearching.value ? library.value.findSongs(typed.value) : []))
export const current = () => typed.value

export function type(t: string) { isSettled = false; if (lineOf.value === 'search') searchText.value = t; else text.value = t; cursor.value = 0; picked.value = new Set(); if (message.value) message.value = null }

export function step(by: number, extend: boolean) {
  const all = found.value
  if (!all.length) return
  const from = Math.min(cursor.value, all.length - 1), to = Math.max(0, Math.min(all.length - 1, from + by))
  if (extend) picked.value = new Set([...(picked.value.size ? picked.value : [all[from]!.id]), all[to]!.id])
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
export function enter(verb: Verb = primary.value) {
  const s = found.value[cursor.value]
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
export const focusLine = () => { const i = document.querySelector<HTMLInputElement>('.line input, .line textarea'); i?.focus(); return !!i }

/** The line of the page that comes next takes the keyboard as soon as it's there. */
let isWanted = false
export const wantLine = () => { isWanted = true }
export const takesKeyboard = () => { const w = isWanted; isWanted = false; return w || lineOf.peek() === 'search' }

export function beginList(songs: readonly string[] = []) { forNew.value = songs; open('new') }

// A new page has a new line.
let before = ''
effect(() => { const k = pageKey.value; if (k !== before) { before = k; text.value = ''; cursor.value = 0; picked.value = new Set(); isSettled = false } })
