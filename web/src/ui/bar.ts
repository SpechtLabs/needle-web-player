// The bar with the song makes room. On a phone it folds into one row with the tabs while a page scrolls down. Paused, it can be
// pulled down and is gone until something plays; Home keeps the song, and the queue stays as it is.
import { effect, signal } from '@preact/signals'
import * as M from '../model.ts'
import { at } from '../route.ts'
import { recall, remember } from '../store.ts'

/** The tabs are two buttons, and the bar lies between them. */
export const isFolded = signal(false)
/** Put away. It's back as soon as something plays. */
export const isAway = signal(recall('barAway', false))

effect(() => { if (M.player.playing.value) isAway.value = false })
effect(() => { remember('barAway', isAway.value) })
effect(() => { void at.value; fold(false) })

export function putAway() {
  if (M.player.playing.peek()) { M.say('It stays while music plays'); return }
  isAway.value = true
  M.step('Put away', () => { isAway.value = false }); M.say('Put away, and kept on Home', { undo: true })
}

let seen: Element | null = null, last = 0, way = 0, still = 0
export function fold(on: boolean) {
  if (isFolded.peek() === on) return
  const from = document.querySelector('.mini')?.getBoundingClientRect()
  isFolded.value = on; way = 0; still = performance.now() + 350
  if (from) requestAnimationFrame(() => glide(from, on))
}
/** From where the bar was to where it is. Going down it gets narrow first, going up it gets wide last, so it stays off the buttons. */
function glide(from: DOMRect, down: boolean) {
  const el = document.querySelector<HTMLElement>('.mini'); if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const to = el.getBoundingClientRect(), easing = 'cubic-bezier(.3, .8, .3, 1)'
  el.animate([{ transform: `translateY(${from.bottom - to.bottom}px)`, height: `${from.height}px` }, { transform: 'none', height: `${to.height}px` }], { duration: down ? 320 : 240, easing })
  el.animate([{ marginLeft: `${from.left - to.left}px`, marginRight: `${to.right - from.right}px` }, { marginLeft: '0', marginRight: '0' }], { duration: down ? 220 : 320, easing })
  // The names of the tabs come when the bar has left their place.
  if (!down) document.querySelector('.tabs')?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.25 }, { opacity: 1 }], 300)
}
/** A page scrolled. Folding makes it higher, which moves a page at its end by itself, so that doesn't count. */
export function follow(e: Event) {
  const el = e.target as HTMLElement
  if (!el.classList?.contains('scroll')) return
  const y = el.scrollTop, room = el.scrollHeight - el.clientHeight
  if (el !== seen) { seen = el; last = y; way = 0; return }
  const d = y - last
  last = y
  if (y < 8) { fold(false); return }
  if (performance.now() < still) return
  way = Math.sign(d) === Math.sign(way) ? way + d : d
  if (way > 24 && room > 240) fold(true)
  else if (way < -40 && room - y > 2) fold(false)
}

/** Follows a finger downwards, `box` being what moves. A tap stays a tap. */
export function pull(e: PointerEvent, box: HTMLElement | null) {
  if (!box || e.button) return
  const x = e.clientX, y = e.clientY, id = e.pointerId, began = performance.now()
  let by = 0, isHeld = false
  const move = (m: PointerEvent) => {
    if (m.pointerId !== id) return
    by = m.clientY - y
    if (!isHeld) { if (by < 10 || by < Math.abs(m.clientX - x)) return; isHeld = true; box.style.transition = 'none' }
    const d = Math.max(0, by - 10), free = !M.player.playing.peek()
    box.style.transform = `translateY(${free ? d : 12 * (1 - Math.exp(-d / 50))}px)`
    if (free) box.style.opacity = String(1 - Math.min(0.6, d / 140))
  }
  const end = (u: PointerEvent) => {
    if (u.pointerId !== id) return
    removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end)
    if (!isHeld) return
    box.style.transition = box.style.transform = box.style.opacity = ''
    // The button under the finger would take this for a click.
    const no = (c: Event) => { if (box.contains(c.target as Node)) { c.stopPropagation(); c.preventDefault() } }
    addEventListener('click', no, true); setTimeout(() => removeEventListener('click', no, true), 50)
    if (u.type === 'pointerup' && (by > 44 || by > 20 && by / (performance.now() - began) > 0.5)) putAway()
  }
  addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end)
}
