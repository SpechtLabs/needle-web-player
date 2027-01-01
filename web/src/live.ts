// needle on other devices of the same account. The page's server passes words between them, never sound.
import { signal } from '@preact/signals'
import * as Q from './queue.ts'

export type Kind = 'tv' | 'phone' | 'pad' | 'mac' | 'web'
/** What every device shows of itself. */
export interface Brief { song: string; title: string; artist: string; playing: boolean }
export interface Device { id: string; name: string; kind: Kind; now: Brief | null }
type Items = [id: string, song: string, added: 0 | 1, order: number][]
export interface WireQueue { source: Q.Source | null; shuffled: boolean; played: Items; current: Items; added: Items; rest: Items }
export interface State {
  v: 1; phase: 'playing' | 'waiting' | 'paused' | 'stopped'; position: number; repeat: 'off' | 'all' | 'one'
  /** Missing where needle has no volume of its own. */
  volume?: number
  /** The last command it carried out, for each device that sent one. */
  done: Record<string, number>
  queue: WireQueue
}
export type Wish =
  | { do: 'play'; queue: WireQueue; position: number; playing: boolean } | { do: 'arrange'; queue: WireQueue }
  | { do: 'resume' | 'pause' | 'next' | 'previous' } | { do: 'seek'; position: number } | { do: 'repeat'; repeat: State['repeat'] } | { do: 'volume'; volume: number }

/** "on Apple TV", but "in Chrome on Mac". */
export const where = (d: { name: string; kind: Kind }) => `${d.kind === 'web' ? 'in' : 'on'} ${d.name}`

// MARK: names for the songs in a queue

// Here they're numbers, on the way they're UUIDs, because that's what the apps use. Both sides have to mean the same one.
const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('')
export const makeId = () => { const h = hex(16); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20)}` }
const mine = makeId().slice(0, 24), names = new Map<number, string>(), keys = new Map<string, number>()
const nameOf = (key: number) => names.get(key) ?? mine + key.toString(16).padStart(12, '0')
function keyOf(name: string): number {
  const n = name.toLowerCase()
  if (n.startsWith(mine)) return parseInt(n.slice(24), 16)
  let k = keys.get(n)
  if (k === undefined) { k = Q.newKey(); keys.set(n, k); names.set(k, n) }
  return k
}
export function pack(q: Q.Queue): WireQueue {
  const p = (l: readonly Q.Entry[]): Items => l.map((e) => [nameOf(e.key), e.song, e.added ? 1 : 0, e.order])
  return { source: q.source, shuffled: q.shuffled, played: p(q.played), current: p(q.current ? [q.current] : []), added: p(q.added), rest: p(q.rest) }
}
export function unpack(w: WireQueue): Q.Queue {
  const u = (l: Items): Q.Entry[] => l.map(([n, song, added, order]) => ({ key: keyOf(n), song, added: !!added, order }))
  return { source: w.source, shuffled: w.shuffled, played: u(w.played), current: u(w.current)[0] ?? null, added: u(w.added), rest: u(w.rest) }
}

// MARK: the connection

const me = makeId()
export const others = signal<Device[]>([])
/** False while the server can't be reached, or is one that doesn't know about devices. */
export const isLinked = signal(false)

interface Listener { brief: () => Brief | null; state: () => State; wish: (from: string, n: number, w: Wish) => void; heard: (from: string, s: State, seconds: number) => void; gone: (id: string) => void }
let on: Listener | null = null, stream: EventSource | null = null, isWanted = false, follows = '', saying = 0, again = 0, n = 0

/** What this browser calls itself on the other devices. */
function nameOfBrowser(): string {
  const a = navigator.userAgent, app = /Edg\//.test(a) ? 'Edge' : /Firefox\//.test(a) ? 'Firefox' : /Chrome\//.test(a) ? 'Chrome' : /Safari\//.test(a) ? 'Safari' : 'Browser'
  const on = /iPhone/.test(a) ? 'iPhone' : /iPad/.test(a) || (/Mac/.test(a) && navigator.maxTouchPoints > 1) ? 'iPad' : /Mac/.test(a) ? 'Mac' : /Windows/.test(a) ? 'Windows' : /Android/.test(a) ? 'Android' : /Linux/.test(a) ? 'Linux' : ''
  return on ? `${app} on ${on}` : app
}

export function link(l: Listener) {
  on = l
  connect()
  // A word now and then says that this one is still here.
  setInterval(() => { if (isLinked.peek()) tell() }, 25_000)
  addEventListener('pagehide', () => stream?.close())
  addEventListener('pageshow', (e) => { if (e.persisted) connect() })
  addEventListener('online', connect)
}
function connect() {
  clearTimeout(again); stream?.close()
  const s = stream = new EventSource(`live?${new URLSearchParams({ device: me, name: nameOfBrowser(), kind: 'web' })}`)
  const hear = <T>(name: string, f: (v: T) => void) => s.addEventListener(name, (e) => { if (s === stream) f(JSON.parse((e as MessageEvent<string>).data) as T) })
  s.onopen = () => { isWanted = false; isLinked.value = true; if (follows) void post({ follow: follows }); tell() }
  s.onerror = () => {
    isLinked.value = false
    // The browser tries again by itself, unless the server said no. An older one doesn't have this at all.
    if (s.readyState === EventSource.CLOSED && s === stream) { others.value = []; again = window.setTimeout(connect, 300_000) }
  }
  hear<Device[]>('devices', (all) => {
    others.value = all.filter((d) => d.id !== me)
    if (follows && !all.some((d) => d.id === follows)) { missing ||= window.setTimeout(() => { const id = follows; missing = 0; if (id && !others.peek().some((d) => d.id === id)) on?.gone(id) }, 8000) }
  })
  hear<boolean>('wanted', (yes) => { isWanted = yes; if (yes) tell() })
  hear<{ from: string; age: number; state: State }>('state', (e) => { if (e.from === follows && e.state.v === 1) on?.heard(e.from, e.state, e.state.phase === 'playing' ? e.age / 1000 : 0) })
  hear<{ from: string; do: { n: number } & Wish }>('do', (e) => on?.wish(e.from, e.do.n, e.do))
}
let missing = 0

// One after the other, so that words arrive in the order they were said.
let line: Promise<unknown> = Promise.resolve()
function post(body: object | (() => object)): Promise<boolean> {
  const sent = line.then(async () => {
    try { return (await fetch(`live?device=${me}`, { method: 'POST', signal: AbortSignal.timeout(8000), headers: { 'X-Needle': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(typeof body === 'function' ? body() : body) })).ok } catch { return false }
  })
  line = sent
  return sent
}
/** Tells the others what plays here. Everything about it only if somebody wants to know. */
export function tell() {
  clearTimeout(saying)
  saying = window.setTimeout(() => { const o = on; if (o && isLinked.peek()) void post(() => ({ now: o.brief(), ...(isWanted ? { state: o.state() } : {}) })) }, 60)
}
export function follow(id: string) { follows = id; clearTimeout(missing); missing = 0; void post({ follow: id }) }

/** Asks a device to do something. The number comes back in its state once that's done. */
export function ask(to: string, w: Wish, failed: () => void): number {
  const num = ++n
  void post({ to, do: { n: num, ...w } }).then((ok) => { if (!ok) failed() })
  return num
}
/** Whether a state knows of everything this device asked for. */
export const knows = (s: State, num: number) => (s.done[me] ?? 0) >= num
