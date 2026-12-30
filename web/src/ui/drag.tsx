// Songs can be dragged within a list, between the queue and the rest, and onto a playlist in the sidebar.
import { signal } from '@preact/signals'
import { rem } from './look.ts'

export interface Dragged { label: string; songs: string[]; /** The list they come from, and which of its rows. */ from: string; keys: readonly number[] }
export interface Zone {
  id: string
  /** Rows to drop between. Without them the whole thing takes the songs. */
  count?: number; row?: number
  takes: (d: Dragged) => boolean
  drop: (d: Dragged, index: number) => void
}
const zones = new Map<Element, Zone>()
export function zone(el: Element | null, z: Zone): () => void { if (!el) return () => {}; zones.set(el, z); return () => { if (zones.get(el) === z) zones.delete(el) } }

interface Moving { d: Dragged; x: number; y: number; line: { x: number; y: number; w: number } | null; over: Element | null; index: number }
const moving = signal<Moving | null>(null)
let speed = 0, scroller: Element | null = null, justDropped = false
export const wasDragged = () => justDropped

function place(x: number, y: number) {
  const m = moving.value
  if (!m) return
  let over: Element | null = null, line: Moving['line'] = null, index = 0
  for (let el = document.elementFromPoint(x, y); el; el = el.parentElement) {
    const z = zones.get(el)
    if (!z || !z.takes(m.d)) continue
    over = el
    if (z.count !== undefined && z.row) {
      const r = el.getBoundingClientRect()
      index = Math.max(0, Math.min(z.count, Math.round((y - r.top) / z.row)))
      line = { x: r.left, y: r.top + index * z.row, w: r.width }
    }
    break
  }
  if (m.over !== over) { if (!line) over?.classList.add('takes'); m.over?.classList.remove('takes') }
  scroller = document.elementFromPoint(x, y)?.closest('.scroll') ?? null
  if (scroller) { const r = scroller.getBoundingClientRect(), edge = 3.5 * rem.value; speed = y < r.top + edge ? -(r.top + edge - y) / 5 : y > r.bottom - edge ? (y - r.bottom + edge) / 5 : 0 } else speed = 0
  moving.value = { ...m, x, y, over, line, index }
}
function roll() {
  const m = moving.value
  if (!m) return
  if (speed && scroller) { scroller.scrollTop += speed; place(m.x, m.y) }
  requestAnimationFrame(roll)
}
function end(drop: boolean) {
  const m = moving.value
  if (!m) return
  m.over?.classList.remove('takes')
  const z = m.over && zones.get(m.over)
  moving.value = null; speed = 0
  document.documentElement.classList.remove('dragging')
  justDropped = true; setTimeout(() => { justDropped = false }, 50)
  if (drop && z) z.drop(m.d, m.index)
}

// Has to be there before the touch begins, or a phone scrolls instead.
addEventListener('touchmove', (e) => { if (moving.value) e.preventDefault() }, { passive: false })

/** A mouse drags after a few pixels, a finger after resting a moment, or at once on a handle. */
export function dragFrom(e: PointerEvent, what: () => Dragged) {
  if (e.button !== 0 || moving.value) return
  const touch = e.pointerType !== 'mouse', handle = !!(e.target as Element).closest('.grip'), x0 = e.clientX, y0 = e.clientY, id = e.pointerId
  let timer = 0
  const start = () => {
    moving.value = { d: what(), x: x0, y: y0, line: null, over: null, index: 0 }
    document.documentElement.classList.add('dragging')
    if (touch) navigator.vibrate?.(8)
    place(x0, y0); requestAnimationFrame(roll)
  }
  const move = (m: PointerEvent) => {
    if (m.pointerId !== id) return
    if (moving.value) { place(m.clientX, m.clientY); return }
    const far = Math.hypot(m.clientX - x0, m.clientY - y0)
    if (touch && !handle) { if (far > 8) stop() } else if (far > 5) { start(); place(m.clientX, m.clientY) }
  }
  const up = (u: PointerEvent) => { if (u.pointerId === id) { stop(); end(true) } }
  const cancel = () => { stop(); end(false) }
  const key = (k: KeyboardEvent) => { if (k.key === 'Escape' && moving.value) { k.preventDefault(); k.stopPropagation(); cancel() } }
  const stop = () => { clearTimeout(timer); removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); removeEventListener('keydown', key, true) }
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', cancel); addEventListener('keydown', key, true)
  if (touch && !handle) timer = window.setTimeout(start, 420)
}

export function DragLayer() {
  const m = moving.value
  if (!m) return null
  return <div class="drag-layer" aria-hidden="true">
    {m.line && <div class="drop-line" style={{ left: `${m.line.x}px`, top: `${m.line.y}px`, width: `${m.line.w}px` }} />}
    <div class="ghost" style={{ left: `${m.x}px`, top: `${m.y}px` }}>{m.d.label}</div>
  </div>
}
