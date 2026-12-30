import { computed, signal } from '@preact/signals'
import { edge, fit } from '../ground.ts'

const media = (q: string) => { const m = matchMedia(q), s = signal(m.matches); m.addEventListener('change', () => { s.value = m.matches }); return s }
export const isDark = media('(prefers-color-scheme: dark)')
// In em, so a larger text size counts like a narrower window.
const isWide = media('(min-width: 68em)'), isMid = media('(min-width: 44em)')
export const isTouch = media('(pointer: coarse)')
/** Three layouts: with a column for what plays, with a bar for it, and for one hand. */
export const shape = computed<'wide' | 'mid' | 'phone'>(() => (isWide.value ? 'wide' : isMid.value ? 'mid' : 'phone'))
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
export const mod = (e: KeyboardEvent | MouseEvent) => (isMac ? e.metaKey : e.ctrlKey)
export const keyName = { mod: isMac ? '⌘' : 'Ctrl ', shift: isMac ? '⇧' : 'Shift ', alt: isMac ? '⌥' : 'Alt ' }

/** One rem in pixels, because rows are placed by number. */
export const rem = signal(16)
export function watchTextSize() {
  const probe = document.createElement('div')
  probe.className = 'probe'; probe.ariaHidden = 'true'
  document.body.append(probe)
  new ResizeObserver(() => { rem.value = probe.getBoundingClientRect().height || 16 }).observe(probe)
}

/** Colours for something that takes on a sleeve's edge. */
export function groundOf(cover: string) {
  const c = edge(cover).value
  const g = fit(c ?? (isDark.value ? [0.16, 0.155, 0.15] : [0.9, 0.895, 0.88]), isDark.value)
  return { style: { '--ground': g.color, '--on': g.ink }, class: g.dark ? 'ground deep' : 'ground' }
}
