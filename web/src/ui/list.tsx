// A list of songs. Only the rows that can be seen exist, so a library of any size scrolls the same.
import type { ComponentChildren, RefObject } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { Person } from '../api.ts'
import { peopleOf, type Song } from '../library.ts'
import { fresh, library, player, queue, toggle } from '../model.ts'
import { clock, spoken } from '../say.ts'
import { dragFrom, wasDragged, zone, type Dragged, type Zone } from './drag.tsx'
import { Bars, Icon } from './icons.tsx'
import { isTouch, mod, rem, shape } from './look.ts'
import { showMenu, songItems, type Item } from './menu.tsx'
import { Cover } from './parts.tsx'
import { others } from './people.tsx'
import { Face } from './share.tsx'

/** Which rows are near the visible part of the scrolling area around them. */
export function useWindow(ref: RefObject<HTMLElement | null>, count: number, row: number): [from: number, to: number] {
  const [range, set] = useState<[number, number]>([0, Math.min(count, 24)])
  useLayoutEffect(() => {
    const el = ref.current, scroller = el?.closest('.scroll')
    if (!el || !scroller) return
    const look = () => {
      const top = scroller.getBoundingClientRect().top - el.getBoundingClientRect().top, over = 8
      const from = Math.max(0, Math.min(count, Math.floor(top / row) - over)), to = Math.min(count, Math.max(from, Math.ceil((top + scroller.clientHeight) / row) + over))
      set((old) => (old[0] === from && old[1] === to ? old : [from, to]))
    }
    look()
    scroller.addEventListener('scroll', look, { passive: true })
    const o = new ResizeObserver(look)
    o.observe(scroller); for (const c of scroller.children) o.observe(c)
    return () => { scroller.removeEventListener('scroll', look); o.disconnect() }
  }, [count, row])
  return [range[0], Math.min(range[1], count)]
}
/** Scrolls just enough that a row can be seen. */
export function reveal(el: HTMLElement | null, i: number, row: number, margin = 0) {
  const s = el?.closest('.scroll')
  if (!el || !s) return
  const top = el.getBoundingClientRect().top - s.getBoundingClientRect().top + i * row
  if (top < margin) s.scrollTop += top - margin
  else if (top + row > s.clientHeight - margin) s.scrollTop += top + row - s.clientHeight + margin
}

export interface Row { song: Song; key: number }
interface Props {
  rows: readonly Row[]
  label: string
  onOpen: (i: number) => void
  numbers?: 'place' | 'track'
  covers?: boolean
  albums?: boolean
  small?: boolean
  /** Something to drag by for a finger. */
  grips?: boolean
  /** Who the page is about. A row only names the others: "with B". */
  besides?: readonly string[]
  /** The number in front, where it isn't the place in this list. */
  numberOf?: (row: Row) => number
  nowKey?: number | null
  remove?: (places: ReadonlySet<number>) => void
  /** What removing is called, if songs' menus have it already. */
  removes?: string
  move?: (places: ReadonlySet<number>, to: number) => void
  zone?: Pick<Zone, 'id' | 'takes' | 'drop'>
  items?: (places: ReadonlySet<number>) => Item[]
  /** Songs the last change brought. */
  brought?: ReadonlySet<string>
  /** Who added the song in each row, where that could be several people. */
  by?: (row: Row) => Person | undefined
  /** Songs somebody else added since this person looked. */
  isNew?: (row: Row) => boolean
  /** Songs are still coming in. */
  busy?: boolean
}

export function SongList({ rows, label, onOpen, numbers, covers = true, albums, small, grips, besides, numberOf, nowKey, remove, removes = 'Remove', move, zone: z, items, brought, busy, by: whose, isNew }: Props) {
  const box = useRef<HTMLDivElement>(null), row = Math.round(rem.value * (small ? 3 : isTouch.value ? 3.75 : 3.375)), n = rows.length
  const [from, to] = useWindow(box, n, row)
  const [active, setActive] = useState(0), [picked, pick] = useState<ReadonlySet<number>>(new Set()), focusNext = useRef(false)
  const now = Math.min(active, Math.max(0, n - 1))
  // Another device may change the list too. What's selected then would be other songs, so nothing stays selected.
  const old = useRef(rows)
  useLayoutEffect(() => { const was = old.current; old.current = rows; pick((p) => (p.size && (was.length !== n || [...p].some((i) => was[i]?.song.id !== rows[i]?.song.id)) ? new Set() : p)) }, [rows])
  useEffect(() => zone(box.current, { id: label, takes: () => false, drop: () => {}, ...z, count: n, row }))
  useLayoutEffect(() => { if (focusNext.current) { focusNext.current = false; box.current?.querySelector<HTMLElement>(`[data-i="${now}"] .row-main`)?.focus({ preventScroll: true }) } })

  const second = (s: Song) => !besides ? s.artist : others(s, besides) || (peopleOf(s).some((p) => besides.includes(p.id)) ? (albums && shape.value === 'phone' ? s.album : '') : s.artist)
  const set = (i: number) => (picked.has(i) ? picked : new Set([i]))
  const goTo = (i: number) => { i = Math.max(0, Math.min(n - 1, i)); setActive(i); focusNext.current = true; reveal(box.current, i, row, row) }
  const drop = (places: ReadonlySet<number>, to: number) => { move?.(places, to); pick(new Set()) }
  const by = (places: ReadonlySet<number>, d: number) => { const l = [...places], a = Math.min(...l), b = Math.max(...l); if (d < 0 ? a > 0 : b < n - 1) { drop(places, d < 0 ? a - 1 : b + 2); goTo(now + d) } }
  const menu = (e: MouseEvent | KeyboardEvent, i: number, beside?: Element | null) => {
    const places = set(i), songs = [...places].sort((a, b) => a - b).flatMap((p) => rows[p]?.song ?? [])
    showMenu(songs.length === 1 ? songs[0]!.title : `${songs.length} songs`, [
      ...songItems(songs), ...(items?.(places) ?? []),
      ...(move && places.size === 1 ? [{ label: 'Move up', line: true, off: i === 0, act: () => drop(places, i - 1) }, { label: 'Move down', off: i === n - 1, act: () => drop(places, i + 2) }] : []),
      ...(remove && removes === 'Remove' ? [{ label: removes, line: true, act: () => remove(places) }] : []),
    ], e, beside)
  }
  const key = (e: KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (d && e.altKey) { if (move) by(set(i), d) }
    else if (d) { if (e.shiftKey) pick(new Set([...picked, i, Math.max(0, Math.min(n - 1, i + d))])); else if (picked.size) pick(new Set()); goTo(i + d) }
    else if (e.key === 'Home') goTo(0)
    else if (e.key === 'End') goTo(n - 1)
    else if (e.key === 'PageDown') goTo(i + 10)
    else if (e.key === 'PageUp') goTo(i - 10)
    else if ((e.key === 'Delete' || e.key === 'Backspace') && remove) { remove(set(i)); goTo(Math.min(i, n - 2)) }
    else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10') || e.key === 'm') menu(e, i)
    else if (e.key === 'Escape' && picked.size) pick(new Set())
    // The space bar is for the music, here too.
    else if (e.key === ' ') toggle()
    else return
    e.preventDefault(); e.stopPropagation()
  }
  const click = (e: MouseEvent, i: number) => {
    if (wasDragged()) return
    setActive(i)
    if (mod(e)) { const p = new Set(picked); if (!p.delete(i)) p.add(i); pick(p) }
    else if (e.shiftKey) { const [a, b] = [Math.min(now, i), Math.max(now, i)]; pick(new Set(Array.from({ length: b - a + 1 }, (_, k) => a + k))) }
    else { pick(new Set()); onOpen(i) }
  }
  const drag = (i: number): Dragged => { const p = [...set(i)].sort((a, b) => a - b), songs = p.map((x) => rows[x]!.song); return { label: songs.length === 1 ? songs[0]!.title : `${songs.length} songs`, songs: songs.map((s) => s.id), from: z?.id ?? '', keys: p.map((x) => rows[x]!.key) } }

  return <div class={`songs${small ? ' small' : ''}${busy ? ' busy' : ''}`} ref={box} role="list" aria-label={label} aria-busy={busy || undefined} style={{ '--row': `${row}px`, height: `${n * row}px` }}>
    {rows.slice(from, to).map((r, k) => {
      const i = from + k, s = r.song, who = whose?.(r), news = isNew?.(r), isNow = nowKey === undefined ? queue.value.current?.song === s.id : nowKey === r.key
      const names = [s.title, s.artist, spoken(s.seconds)].join(', ') + (isNow ? ', playing' : '') + (picked.has(i) ? ', selected' : '') + (brought?.has(s.id) ? ', added just now' : '') + (who ? `, added by ${who.name === 'You' ? 'you' : who.name}` : '') + (news ? ', new' : '')
      return <div key={r.key} data-i={i} role="listitem" aria-setsize={n} aria-posinset={i + 1} class={`row${isNow ? ' now' : ''}${picked.has(i) ? ' picked' : ''}${fresh.value.has(s.id) ? ' fresh' : ''}${brought?.has(s.id) ? ' brought' : ''}`} style={{ top: `${i * row}px` }}
        onPointerDown={(e) => { if (!(e.target as Element).closest('.more')) dragFrom(e, () => drag(i)) }} onContextMenu={(e) => { if (isTouch.value && e.button !== 2) { e.preventDefault(); return } menu(e, i) }}>
        <button type="button" class="row-main" tabIndex={i === now || (k === 0 && (now < from || now >= to)) ? 0 : -1} aria-label={names} onFocus={() => { if (active !== i) setActive(i) }} onKeyDown={(e) => key(e, i)} onKeyUp={(e) => { if (e.key === ' ') e.preventDefault() }} onClick={(e) => click(e, i)} />
        {numbers && <span class="number" aria-hidden="true">{isNow ? <Bars still={!player.playing.value} /> : <><span class="digits">{numbers === 'track' ? s.track || i + 1 : numberOf?.(r) ?? i + 1}</span><Icon name="play" /></>}</span>}
        {covers && <Cover id={library.value.coverOf(s)} />}
        <span class="names" aria-hidden="true"><span class="title">{isNow && !numbers && <Bars still={!player.playing.value} />}<span>{s.title}</span></span>{second(s) && <span class="artist">{second(s)}{news && <b class="new"> · new</b>}</span>}</span>
        {albums && <span class="album" aria-hidden="true">{s.album}</span>}
        {who && <Face of={who} small />}
        <span class="time" aria-hidden="true">{clock(s.seconds)}</span>
        <button type="button" class="icon-button more" tabIndex={i === now ? 0 : -1} aria-label={`More for ${s.title}`} aria-haspopup="menu" onClick={(e) => menu(e, i)}><Icon name="more" /></button>
        {move && grips && <span class="grip" aria-hidden="true"><Icon name="grip" /></span>}
      </div>
    })}
  </div>
}

export const Note = ({ children }: { children: ComponentChildren }) => <p class="note">{children}</p>
