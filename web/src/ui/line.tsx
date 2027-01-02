import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'
import type { Song } from '../library.ts'
import { addToList, isNow, library, list, message, queue, undo } from '../model.ts'
import { at } from '../route.ts'
import { clock, count } from '../say.ts'
import { dragFrom, wasDragged } from './drag.tsx'
import { Bars, Icon, type IconName } from './icons.tsx'
import { isTouch, keyName, mod, rem, shape } from './look.ts'
import { reveal, useWindow } from './list.tsx'
import { showMenu, songItems } from './menu.tsx'
import { Cover } from './parts.tsx'
import { foundSum } from './find.tsx'
import { chosen, current, cursor, enter, escape, found, hits, isSearching, isTyping, lineOf, perform, picked, primary, saysInLine, step, takesKeyboard, type, type Verb } from './typing.ts'

export function Line({ prompt, search, more }: { prompt: string; search?: boolean; more?: { icon: IconName; label: string; act: () => void } }) {
  const input = useRef<HTMLInputElement>(null), kinds = search ? hits.value : null, here = kinds ? kinds[Math.min(cursor.value, kinds.length - 1)]?.key : found.value[Math.min(cursor.value, found.value.length - 1)]?.id, m = saysInLine.value ? message.value : null, n = found.value.length
  useLayoutEffect(() => { if (takesKeyboard()) input.current?.focus() }, [])
  const key = (e: KeyboardEvent) => {
    // While an input method puts a word together, as for Japanese, the keys belong to it.
    if (e.isComposing) return
    if (e.key === 'ArrowDown') step(1, e.shiftKey)
    else if (e.key === 'ArrowUp') step(-1, e.shiftKey)
    else if (e.key === 'PageDown') step(8, false)
    else if (e.key === 'PageUp') step(-8, false)
    else if (e.key === 'Enter') { const verb: Verb | undefined = mod(e) ? 'next' : e.shiftKey ? 'queue' : e.altKey ? 'play' : undefined; enter(verb); if ((verb ?? primary.value) !== 'play') input.current?.select() }
    else if (e.key === 'Escape') { if (!escape()) input.current?.blur() }
    else return
    e.preventDefault(); e.stopPropagation()
  }
  const again = m?.again
  return <div class={search ? 'line search' : 'line'} role="search">
    <span class="line-mark"><Icon name={search ? 'search' : 'plus'} /></span>
    <input ref={input} type="text" value={current()} placeholder={prompt} aria-label={prompt} autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck={false} enterkeyhint={primary.value === 'play' ? 'go' : 'done'}
      role="combobox" aria-expanded={isSearching.value} aria-controls="results" aria-autocomplete="list" aria-activedescendant={isSearching.value && here ? `hit-${here}` : undefined}
      onInput={(e) => type(e.currentTarget.value)} onKeyDown={key} onFocus={() => { isTyping.value = true }} onBlur={() => { isTyping.value = false }} />
    <span class="line-end" onPointerDown={(e) => e.preventDefault()}>
      {m ? <><span class="line-says">{m.text}</span>{m.undo && <button type="button" class="chip" onClick={undo}>Undo</button>}{again && <button type="button" class="chip" onClick={() => addToList(again[0]!, again.slice(1), undefined, true)}>Add again</button>}</>
        : isSearching.value ? <><span class="line-says">{search ? foundSum() : count(n, 'song')}</span><button type="button" class="icon-button" aria-label="Clear" title="Clear (esc)" onClick={() => { type(''); input.current?.focus() }}><Icon name="close" /></button></> : null}
      {more && !isSearching.value && <button type="button" class="icon-button" aria-label={more.label} title={more.label} onClick={more.act}><Icon name={more.icon} /></button>}
    </span>
  </div>
}

/** What was found. The line keeps the keyboard, so these rows are only marked and never focused. */
export function Results() {
  const box = useRef<HTMLDivElement>(null), all = found.value, row = Math.round(rem.value * (isTouch.value ? 3.75 : 3.25)), [from, to] = useWindow(box, all.length, row)
  const here = Math.min(cursor.value, all.length - 1), l = at.value.page === 'playlist' ? list(at.value.id) : undefined, main = primary.value
  useLayoutEffect(() => { if (here >= 0) reveal(box.current, here, row) }, [here, row])
  useEffect(() => { if (cursor.value === 0) box.current?.closest('.scroll')?.scrollTo(0, 0) }, [all])
  if (!isSearching.value) return null
  if (!all.length) return <p class="note" id="results">Nothing in your library matches “{current().trim()}”.</p>
  const status = (s: Song) => {
    const place = l?.songs.indexOf(s.id) ?? -1
    if (place >= 0) return `No. ${place + 1}`
    const q = queue.value.added.findIndex((e) => e.song === s.id)
    return main === 'add' || q < 0 ? '' : q === 0 ? 'Up next' : 'In queue'
  }
  const doing = main === 'add' ? 'Add' : main === 'queue' ? 'Queue' : 'Play'
  return <div class="songs hits" id="results" ref={box} role="listbox" aria-label="Found songs" aria-multiselectable="true" style={{ '--row': `${row}px`, height: `${all.length * row}px` }} onPointerDown={(e) => { if (e.pointerType === 'mouse') e.preventDefault() }}>
    {all.slice(from, to).map((s, k) => {
      const i = from + k, on = i === here, note = status(s)
      return <div key={s.id} id={`hit-${s.id}`} role="option" aria-selected={on || picked.value.has(s.id)}
        class={`row${isNow(s.id) ? ' now' : ''}${on ? ' on' : ''}${picked.value.has(s.id) ? ' picked' : ''}`} style={{ top: `${i * row}px` }}
        onPointerDown={(e) => { if (!(e.target as Element).closest('.hit-does')) dragFrom(e, () => { const c = chosen(s); return { label: c.length === 1 ? s.title : `${c.length} songs`, songs: c.map((x) => x.id), from: 'hits', keys: [] } }) }}
        onContextMenu={(e) => { if (isTouch.value && e.button !== 2) { e.preventDefault(); return } showMenu(s.title, songItems(chosen(s)), e) }}
        onClick={(e) => { if (wasDragged()) return; cursor.value = i; if (mod(e)) { const p = new Set(picked.value); if (!p.delete(s.id)) p.add(s.id); picked.value = p } else perform(main, chosen(s)) }}>
        <Cover id={library.value.coverOf(s)} />
        <span class="names"><span class="title">{isNow(s.id) && <Bars />}<span>{s.title}</span></span><span class="artist">{s.artist} · {s.album}</span></span>
        {note && <span class="status">{note}</span>}
        <span class="time">{clock(s.seconds)}</span>
        {/* For the pointer only: the same things have keys in the line, and a menu. */}
        <span class="hit-does" aria-hidden="true">
          {main !== 'play' && <span class="icon-button quiet" title={`Play now (${keyName.alt}↩)`} onClick={(e) => { e.stopPropagation(); perform('play', [s]) }}><Icon name="play" /></span>}
          <span class="chip" title={main === 'play' ? `Play next (${keyName.mod}↩)` : `${doing} (↩)`} onClick={(e) => { e.stopPropagation(); perform(main === 'play' ? 'next' : main, chosen(s)) }}>{main === 'play' ? 'Next' : doing}</span>
        </span>
      </div>
    })}
  </div>
}

/** Where the results stand: beside the list where there's room, otherwise under the line. */
export const hitsBeside = () => shape.value === 'wide' && isSearching.value && lineOf.value !== 'search'
export const hitsBelow = () => shape.value !== 'wide' && isSearching.value && lineOf.value !== 'search'
