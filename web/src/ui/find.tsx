// Finding: everything in the library on the search page, and each list for itself.
import { effect, signal } from '@preact/signals'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { Song } from '../library.ts'
import * as M from '../model.ts'
import { open, pageKey } from '../route.ts'
import { clock, count } from '../say.ts'
import { dragFrom, wasDragged } from './drag.tsx'
import { Bars, Icon } from './icons.tsx'
import { reveal, useWindow } from './list.tsx'
import { isTouch, keyName, mod, rem, shape } from './look.ts'
import { showMenu, songItems, type Item } from './menu.tsx'
import { Cover, Mosaic } from './parts.tsx'
import { Portrait, Portraits } from './people.tsx'
import { aboutHit, chosen, forgetFound, foundLately, hitOf, cursor, hits, hitRows, hitsClose, isTyping, nameOf, openHit, perform, picked, searchText, songsOfHit, type Hit } from './typing.ts'

/** What's typed into the line of a list. It's kept with the page's place in the browser's history: back brings it again, a fresh visit has an empty line. */
const words = signal<{ key: string; text: string }>({ key: '', text: '' })
effect(() => { void pageKey.value; words.value = { key: '', text: '' } })
export function useFinder(): string {
  const key = pageKey.value
  if (words.peek().key !== key) words.value = { key, text: String((history.state as { find?: string } | null)?.find ?? '') }
  return words.value.key === key ? words.value.text : ''
}
function write(text: string) {
  words.value = { key: pageKey.peek(), text }
  history.replaceState({ ...(history.state as object | null), find: text }, '')
  document.querySelector('.page .scroll')?.scrollTo(0, 0)
}
/** The line of one list. */
export function Finder({ prompt }: { prompt: string }) {
  const box = useRef<HTMLInputElement>(null), text = useFinder()
  useEffect(() => () => { if (isTyping.peek()) isTyping.value = false }, [])
  return <label class="finder"><Icon name="search" /><input ref={box} type="text" value={text} placeholder={prompt} aria-label={prompt} autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck={false} enterkeyhint="search"
    onInput={(e) => write(e.currentTarget.value)} onFocus={() => { if (shape.peek() === 'phone') isTyping.value = true }} onBlur={() => { isTyping.value = false }}
    onKeyDown={(e) => {
      if (e.isComposing) return
      if (e.key === 'Escape') { if (text) write(''); else e.currentTarget.blur() }
      else if (e.key === 'ArrowDown') { const r = document.querySelector<HTMLElement>('.page .row-main, .page .tiles a, .page .person'); r?.focus() } else if (e.key === 'Enter') e.currentTarget.blur(); else return
      e.preventDefault(); e.stopPropagation()
    }} />{text && <button type="button" class="icon-button" aria-label="Clear" onPointerDown={(e) => e.preventDefault()} onClick={() => { write(''); box.current?.focus() }}><Icon name="close" /></button>}</label>
}
/** The way from one list to everything. */
export const Elsewhere = ({ isEmpty, in: where }: { isEmpty: boolean; in: string }) => <div class="elsewhere-row">{isEmpty && <p class="note">Nothing in {where} is called “{words.value.text.trim()}”.</p>}
  <button type="button" class="find-all" onClick={() => { searchText.value = words.peek().text; cursor.value = 0; open('search') }}><Icon name="search" /><span>Search everything for “{words.value.text.trim()}”</span><Icon name="right" /></button></div>

const Picture = ({ hit: h }: { hit: Hit }) => h.kind === 'song' ? <Cover id={M.library.value.coverOf(h.song)} /> : h.kind === 'artist' ? <Portrait artist={h.artist} /> : h.kind === 'album' ? <Cover id={h.album.cover} name={h.album.name} /> : h.kind === 'list' ? <Mosaic songs={h.list.songs} size={160} /> : <Portraits artists={h.artists} />
const sourceOf = (h: Hit): Item[] => { const s = songsOfHit(h); return [{ label: 'Open', act: () => openHit(h) }, { label: 'Play', off: !s.length, act: () => openHit(h, 'play') }, ...songItems(s).filter((i) => i.label !== 'Play now')] }

/** Everything that was found: the best of each kind on top, then the rest, kind by kind. The line keeps the keyboard, so rows are only marked. */
export function Hits() {
  const box = useRef<HTMLDivElement>(null), rows = hitRows.value, all = hits.value, row = Math.round(rem.value * (isTouch.value ? 3.75 : 3.375)), [from, to] = useWindow(box, rows.length, row)
  const here = all[Math.min(cursor.value, all.length - 1)], place = here ? rows.indexOf(here) : -1, [near] = useState(() => ({ text: '' }))
  useLayoutEffect(() => { if (place >= 0) reveal(box.current, cursor.peek() === 0 ? 0 : place, row) }, [place, row])
  useEffect(() => { if (near.text !== searchText.value) { near.text = searchText.value; box.current?.closest('.scroll')?.scrollTo(0, 0) } })
  const none = !all.length || hitsClose.value
  return <>{none && <p class="note" id={all.length ? undefined : 'results'}>Nothing in your library is called “{searchText.value.trim()}”.</p>}
    {all.length > 0 && <div class="songs hits" id="results" ref={box} role="listbox" aria-label="Found" aria-multiselectable="true" style={{ '--row': `${row}px`, height: `${rows.length * row}px` }} onPointerDown={(e) => { if (e.pointerType === 'mouse') e.preventDefault() }}>
      {rows.slice(from, to).map((h, k) => {
        const i = from + k, top = { top: `${i * row}px` }
        if (typeof h === 'string') return <h2 key={`head ${h}`} class="hits-head" role="presentation" style={top}>{h}</h2>
        const s: Song | null = h.kind === 'song' ? h.song : null, on = h === here, name = nameOf(h)
        return <div key={h.key} id={`hit-${h.key}`} role="option" aria-selected={on || (!!s && picked.value.has(s.id))} class={`row${s && M.isNow(s.id) ? ' now' : ''}${on ? ' on' : ''}${s && picked.value.has(s.id) ? ' picked' : ''}`} style={top}
          onPointerDown={(e) => { if (!(e.target as Element).closest('.hit-does')) dragFrom(e, () => { const c = s ? chosen(s) : songsOfHit(h); return { label: c.length === 1 ? c[0]!.title : s ? `${c.length} songs` : name, songs: c.map((x) => x.id), from: 'hits', keys: [] } }) }}
          onContextMenu={(e) => { if (isTouch.value && e.button !== 2) { e.preventDefault(); return } showMenu(name, s ? songItems(chosen(s)) : sourceOf(h), e) }}
          onClick={(e) => { if (wasDragged()) return; cursor.value = all.indexOf(h); if (s && mod(e)) { const p = new Set(picked.value); if (!p.delete(s.id)) p.add(s.id); picked.value = p } else if (s) perform('play', chosen(s)); else openHit(h) }}>
          <Picture hit={h} />
          <span class="names"><span class="title">{s && M.isNow(s.id) && <Bars />}<span>{name}</span></span><span class="artist">{aboutHit(h)}</span></span>
          {s ? <span class="time">{clock(s.seconds)}</span> : <span class="time"><Icon name="right" /></span>}
          <span class="hit-does" aria-hidden="true">{s ? <span class="chip" title={`Play next (${keyName.mod}↩)`} onClick={(e) => { e.stopPropagation(); perform('next', chosen(s)) }}>Next</span> : <span class="chip" title={`Play (${keyName.alt}↩)`} onClick={(e) => { e.stopPropagation(); openHit(h, 'play') }}>Play</span>}</span>
        </div>
      })}
    </div>}</>
}
/** What somebody went to from here, to go there again. */
export function Lately() {
  const all = foundLately.value.flatMap((k) => hitOf(k) ?? [])
  return all.length ? <section class="shelf"><header><h2>Found lately</h2><button type="button" class="text-button" onClick={() => forgetFound()}>Clear</button></header><div class="columns">{all.map((h) => <button key={h.key} type="button" class="small-song" onClick={() => openHit(h)}><Picture hit={h} /><span class="names"><span class="title"><span>{nameOf(h)}</span></span><span class="artist">{aboutHit(h)}</span></span></button>)}</div></section> : null
}
export const foundSum = () => hitsClose.value ? 'Close to it' : [(['song', 'song'] as const), (['artist', 'artist'] as const), (['album', 'album'] as const), (['list', 'playlist'] as const)].map(([k, name]) => [hits.value.filter((h) => h.kind === k).length, name] as const).filter((x) => x[0]).slice(0, shape.value === 'phone' ? 1 : 4).map(([n, name]) => count(n, name)).join(' · ')
