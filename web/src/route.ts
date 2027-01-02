// Where somebody is. The address says it, so the browser's back button works.
import { computed, signal } from '@preact/signals'

export type Page = 'home' | 'search' | 'playlists' | 'playlist' | 'new' | 'describe' | 'songs' | 'albums' | 'album' | 'artists' | 'artist' | 'together' | 'favorites' | 'library' | 'queue' | 'settings'
export interface At { page: Page; id: string }
const pages: Page[] = ['home', 'search', 'playlists', 'playlist', 'new', 'describe', 'songs', 'albums', 'album', 'artists', 'artist', 'together', 'favorites', 'library', 'queue', 'settings']

const read = (): At | 'playing' => {
  const [page, id] = location.hash.replace(/^#\/?/, '').split('/')
  if (page === 'playing') return 'playing'
  let name = ''
  try { name = decodeURIComponent(id ?? '') } catch { /* a broken address leads home */ }
  return pages.includes(page as Page) ? { page: page as Page, id: name } : { page: 'home', id: '' }
}
const first = read()
export const at = signal<At>(first === 'playing' ? { page: 'home', id: '' } : first)
/** The player covers the page it was opened from. */
export const showsPlayer = signal(first === 'playing')

/** A new playlist gets another id from the server while somebody types into it. It stays the same page. */
const aliases = new Map<string, string>()
export const pageKey = computed(() => `${at.value.page}/${aliases.get(at.value.id) ?? at.value.id}`)
export function renamePage(old: string, id: string) { aliases.set(id, old); if (at.value.id === old) { at.value = { ...at.value, id }; if (!showsPlayer.value) history.replaceState(history.state, '', href(at.value.page, id)) } }

export const href = (page: Page, id = '') => `#/${page === 'home' ? '' : page}${id ? `/${encodeURIComponent(id)}` : ''}`
export function open(page: Page, id = '') { if (location.hash !== href(page, id)) { location.hash = href(page, id); follow() } else if (showsPlayer.value) closePlayer() }
export function replace(page: Page, id = '') { history.replaceState(history.state, '', href(page, id)); follow() }
let opened = false
export function openPlayer() { if (!showsPlayer.value) { opened = true; location.hash = '#/playing'; follow() } }
export function closePlayer() { if (opened) history.back(); else replace(at.value.page, at.value.id) }

function follow() {
  const to = read()
  if (to === 'playing') { showsPlayer.value = true; return }
  showsPlayer.value = false; opened = false
  if (to.page !== at.value.page || to.id !== at.value.id) at.value = to
}
addEventListener('hashchange', follow)
