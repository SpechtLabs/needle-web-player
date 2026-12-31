// The colour a sleeve has along its edge, and an ink that can be read on it.
import { signal, type Signal } from '@preact/signals'
import { coverAddress } from './api.ts'

type RGB = [number, number, number]
export interface Ground { color: string; ink: string; dark: boolean }

const light = ([r, g, b]: RGB) => { const l = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * l(r) + 0.7152 * l(g) + 0.0722 * l(b) }
const isDark = (c: RGB) => light(c) < 0.18
const contrast = (c: RGB) => (isDark(c) ? 1.05 / (light(c) + 0.05) : (light(c) + 0.05) / 0.053)

/** In a dark room a bright sleeve doesn't light it up: the colour stays and gets deep. Text can always be read, the pale kind too. */
export function fit(c: RGB, dark: boolean): Ground {
  if (dark) {
    const top = Math.max(...c), low = Math.min(...c), colour = top > 0 ? (top - low) / top : 0, goal = Math.min(top, 0.13 + 0.17 * colour)
    if (top > 0) c = c.map((v) => (v * goal) / top) as RGB
  }
  const to = isDark(c) ? 0 : 1
  for (let i = 0; i < 30 && contrast(c) < 7; i++) c = c.map((v) => v + (to - v) * 0.06) as RGB
  const d = isDark(c)
  return { color: `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`, ink: d ? '#fff' : '#0f0f0f', dark: d }
}

const known = new Map<string, Signal<RGB | null>>()
/** The first ones were taken from the whole of wide pictures. */
try { localStorage.removeItem('needle.edges') } catch { /* nothing there */ }
const key = 'needle.edges2'
let stored: Record<string, RGB> = {}
try { stored = JSON.parse(localStorage.getItem(key) ?? '{}') } catch { /* starts empty */ }
let saving = 0

/** Null until the picture has been looked at. */
export function edge(cover: string): Signal<RGB | null> {
  let s = known.get(cover)
  if (s) return s
  s = signal(stored[cover] ?? null)
  known.set(cover, s)
  if (!s.value && cover) void look(cover, s)
  return s
}

/** The square in the middle, as big as the picture has it. */
function drawMiddle(x: CanvasRenderingContext2D, img: HTMLImageElement, n: number) {
  const w = img.naturalWidth, h = img.naturalHeight, side = Math.min(w, h)
  x.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, n, n)
}
let made: { cover: string; address: string | null } | null = null
/** The middle of a cover that isn't square, as a picture of its own. Null for one that is. */
export async function middle(cover: string): Promise<string | null> {
  if (made?.cover === cover) return made.address
  const img = new Image(), c = document.createElement('canvas')
  img.src = coverAddress(cover, 1200)
  try { await img.decode() } catch { return null }
  let address: string | null = null
  if (Math.max(img.naturalWidth, img.naturalHeight) > 1.02 * Math.min(img.naturalWidth, img.naturalHeight)) {
    c.width = c.height = 600
    const x = c.getContext('2d')
    if (x) { drawMiddle(x, img, 600); const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.9)); address = b && URL.createObjectURL(b) }
  }
  if (made?.address) URL.revokeObjectURL(made.address)
  made = { cover, address }
  return address
}

async function look(cover: string, into: Signal<RGB | null>) {
  const img = new Image()
  img.src = coverAddress(cover, 160)
  try { await img.decode() } catch { return }
  const n = 40, c = document.createElement('canvas')
  c.width = c.height = n
  const x = c.getContext('2d', { willReadFrequently: true })
  if (!x) return
  drawMiddle(x, img, n)
  const px = x.getImageData(0, 0, n, n).data, bins = new Map<number, [number, number, number, number]>()
  // The most common colour along the border, averaged over what's close to it.
  for (let i = 0; i < n * n; i++) {
    const col = i % n, row = (i / n) | 0
    if (col > 2 && row > 2 && col < n - 3 && row < n - 3) continue
    const [r, g, b] = [px[i * 4]!, px[i * 4 + 1]!, px[i * 4 + 2]!], k = ((r / 40) | 0) * 100 + ((g / 40) | 0) * 10 + ((b / 40) | 0), o = bins.get(k) ?? [0, 0, 0, 0]
    bins.set(k, [o[0] + 1, o[1] + r, o[2] + g, o[3] + b])
  }
  const [m, r, g, b] = [...bins.values()].reduce((a, v) => (v[0] > a[0] ? v : a))
  into.value = [r / m / 255, g / m / 255, b / m / 255]
  stored[cover] = into.value.map((v) => +v.toFixed(3)) as RGB
  clearTimeout(saving)
  saving = window.setTimeout(() => {
    const all = Object.entries(stored)
    try { localStorage.setItem(key, JSON.stringify(Object.fromEntries(all.slice(-600)))) } catch { /* only a convenience */ }
  }, 1000)
}
