import { signal } from '@preact/signals'
import { useLayoutEffect, useRef } from 'preact/hooks'
import type { Song } from '../library.ts'
import { addToList, addToQueue, artistRating, canAdd, isLoved, library, lists, love, playNext, playNow, rate, rating, steer, theirs } from '../model.ts'
import { open } from '../route.ts'
import { count } from '../say.ts'
import { steerState, type Steer } from '../steer.ts'
import { Icon, type IconName } from './icons.tsx'
import { shape } from './look.ts'
import { beginList } from './typing.ts'

export interface Item { label: string; act?: () => void; items?: Item[]; line?: boolean; off?: boolean; /** One of several to choose from. */ on?: boolean; /** Only says what the next ones are about. */ head?: boolean; /** In full, where the label alone could mean several. */ name?: string; icon?: IconName; /** A second, quieter line. */ note?: string }
interface Shown { title: string; items: Item[]; x: number; y: number; from: Element | null; right?: boolean }
const shown = signal<Shown | null>(null)

/** Opens beside a button, or where the pointer is. */
export function showMenu(title: string, items: Item[], e: MouseEvent | KeyboardEvent, beside?: Element | null) {
  e.preventDefault(); e.stopPropagation()
  const el = beside ?? (e.currentTarget as Element), r = el.getBoundingClientRect(), byMouse = e.type === 'contextmenu' && 'clientX' in e && e.clientX > 0
  shown.value = byMouse ? { title, items, x: e.clientX, y: e.clientY, from: document.activeElement } : { title, items, x: r.right, y: r.bottom + 4, from: document.activeElement, right: true }
}
export const hideMenu = () => { const f = shown.value?.from; shown.value = null; if (f instanceof HTMLElement && f.isConnected) f.focus({ preventScroll: true }) }

/** `isOn` is for the player: the song is on already. */
export function songItems(songs: readonly Song[], isOn = false): Item[] {
  const ids = songs.map((s) => s.id), one = songs.length === 1 ? songs[0]! : null, loved = ids.every(isLoved)
  // One item that opens, so that nothing about stars stands on a page.
  const all = new Set(ids.map(rating)), stars = all.size === 1 ? [...all][0]! : -1, by = new Set(songs.map((s) => s.people?.[0] ?? s.artistId).filter(Boolean))
  return [
    ...(isOn ? [] : [...(one ? [{ label: 'Play now', act: () => playNow(one.id) }] : []), { label: 'Play next', act: () => playNext(ids) }, { label: 'Add to queue', act: () => addToQueue(ids) }]),
    { label: loved ? 'Remove from Favorites' : 'Add to Favorites', line: !isOn, act: () => love(ids, !loved) },
    { label: stars > 0 ? `Rating: ${count(stars, 'star')}` : 'Rating', items: [5, 4, 3, 2, 1, 0].map((n) => ({ label: n ? count(n, 'star') : 'None', on: stars === n, line: !n, act: () => rate(ids, n) })) },
    { label: 'Suggest', items: steerItems(ids, by.size === 1 ? { id: [...by][0]!, name: library.value.artist([...by][0]!)?.name ?? songs[0]!.artist } : null) },
    listsItem(ids),
    ...(one ? [{ label: 'Go to album', line: true, off: !library.value.album(one.albumId), act: () => open('album', one.albumId) }, { label: 'Go to artist', act: () => { const a = library.value.album(one.albumId); const id = library.value.artist(one.artistId) ? one.artistId : a?.artistId; if (id) open('artist', id) } }] : []),
  ]
}
/** More often, less often or never, for songs and for an artist. */
export function steerItems(ids: readonly string[], artist: { id: string; name: string } | null): Item[] {
  const part = (what: string, stars: number, act: (to: Steer) => void): Item[] => {
    const state = steerState(stars), item = (label: string, to: Steer, off = false): Item => ({ label, name: `${what}: ${label}`, off, act: () => act(to) })
    return [{ label: state ? `${what}: ${state}` : what, head: true }, item('More often', 'more', stars === 5), item('Less often', 'less', stars === 2), stars === 1 ? item('Suggest again', 'neutral') : item('Never', 'never')]
  }
  const all = new Set(ids.map(rating))
  return [...(ids.length ? part(ids.length === 1 ? 'This song' : 'These songs', all.size === 1 ? [...all][0]! : 0, (to) => steer(ids, null, to)) : []), ...(artist ? part(artist.name, artistRating(artist.id), (to) => steer([], artist, to)) : [])]
}
export const listsItem = (ids: readonly string[]): Item => ({
  label: 'Add to playlist', items: [{ label: 'New playlist', act: () => beginList(ids) }, ...[...lists.value, ...theirs.value].filter(canAdd).map((l, i) => ({ label: l.name, note: l.from && `From ${l.from.owner.name}`, line: i === 0, act: () => addToList(l.id, ids) }))],
})

export function MenuLayer() {
  const m = shown.value, box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el || !m) return
    if (shape.value !== 'phone') {
      const r = el.getBoundingClientRect(), x = m.right ? m.x - r.width : m.x
      el.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`
      el.style.top = `${m.y + r.height > innerHeight - 8 ? Math.max(8, m.y - r.height - (m.right ? 40 : 0)) : m.y}px`
    }
    el.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }, [m])
  if (!m) return null
  const pick = (i: Item) => { if (i.items) shown.value = { ...m, title: i.label, items: i.items }; else { hideMenu(); i.act?.() } }
  const key = (e: KeyboardEvent) => {
    const all = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')], i = all.indexOf(document.activeElement as HTMLElement)
    const to = { ArrowDown: i + 1, ArrowUp: i - 1 + all.length, Home: 0, End: all.length - 1 }[e.key]
    if (to !== undefined) all[to % all.length]?.focus()
    else if (e.key === 'Escape' || e.key === 'Tab') hideMenu()
    else if (e.key.length === 1 && e.key !== ' ' && !e.metaKey && !e.ctrlKey) [...all.slice(i + 1), ...all].find((b) => b.textContent?.toLowerCase().startsWith(e.key.toLowerCase()))?.focus()
    else { e.stopPropagation(); return }
    e.preventDefault(); e.stopPropagation()
  }
  return <div class="veil" onPointerDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); hideMenu() } }} onContextMenu={(e) => e.preventDefault()}>
    <div class="menu" ref={box} role="menu" aria-label={m.title} onKeyDown={key}>
      <p class="menu-title">{m.title}</p>
      <div class="menu-items">{m.items.map((i, n) => i.head ? <p key={n} class="menu-head" aria-hidden="true">{i.label}</p> : <button key={n} type="button" role={i.on === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={i.on} class={i.line ? 'after-line' : ''} aria-haspopup={i.items ? 'menu' : undefined} aria-label={i.name} disabled={i.off} onClick={() => pick(i)}>{i.icon && <Icon name={i.icon} />}<span>{i.label}{i.note && <small>{i.note}</small>}</span>{i.items ? <Icon name="right" /> : i.on && <Icon name="check" />}</button>)}</div>
    </div>
  </div>
}
