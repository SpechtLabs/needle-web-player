// A playlist from a description. The server streams it song by song; it stays a draft here until somebody saves it.
import { batch, computed, effect, signal } from '@preact/signals'
import { whoAmI } from './api.ts'
import { fold } from './library.ts'
import { moved } from './merge.ts'
import * as M from './model.ts'
import type { Source } from './queue.ts'
import { count, sum } from './say.ts'
import { recall, remember } from './store.ts'

/** One thing somebody asked for, and what came of it. */
export interface Turn { wish: string; added: string[]; gone: string[]; isStopped?: boolean }
export interface Draft {
  name: string; understood: string; lacks: string; songs: string[]; turns: Turn[]
  /** Given by hand, so the model doesn't name it again. */
  isNamed?: boolean
  /** A saved playlist that's being changed. */
  list?: string
}
export type Trouble = 'offline' | 'away' | 'budget' | 'busy' | 'refused' | 'large' | 'failed' | 'slow' | 'nothing'

export const draft = signal<Draft | null>(recall('draft', null))
/** `reading` until the first word comes back, `writing` while songs arrive. */
export const phase = signal<'idle' | 'reading' | 'writing'>('idle')
export const isBusy = computed(() => phase.value !== 'idle')
/** When the request went out. */
export const since = signal(0)
export const trouble = signal<{ kind: Trouble; wish: string; lacks?: string } | null>(null)
/** What's typed and not sent yet, for the description and for a change. */
export const wish = signal<string>(recall('wish', '')), change = signal('')
/** The description is being written again, though there's a draft. */
export const asksAgain = signal(false)
/** What the last change brought, until the next one. */
export const brought = computed<ReadonlySet<string>>(() => new Set(draft.value && (draft.value.turns.length > 1 || draft.value.list) ? draft.value.turns.at(-1)?.added : []))
/** The old list stays, pale, until the first song of the new one is there. */
export const isLeaving = signal(false)
/** For screen readers only. */
export const heard = signal('')

effect(() => remember('draft', draft.value))
effect(() => remember('wish', wish.value))
// Forgotten with everything else when somebody else signs in.
effect(() => { if (M.state.value === 'signedOut') { draft.value = null; wish.value = '' } })

export const source = (d: Draft): Source => ({ kind: 'songs', id: 'draft', title: d.name || 'New playlist' })
export const isOn = () => M.isOn('songs', 'draft')
// It can be put on from the first song, and then what comes next is whatever is in the list by then.
let following = 0
effect(() => {
  const d = draft.value
  if (!d?.songs.length) return
  clearTimeout(following)
  following = window.setTimeout(() => { const now = draft.peek(); if (now && M.queue.peek().current && M.queue.peek().source?.id === 'draft') M.followSource(now.songs, source(now)) }, 250)
})

const edit = (f: (d: Draft) => Draft) => { if (draft.value) draft.value = f(draft.value) }
/** The same, as something that can be taken back. */
function step(name: string, f: (d: Draft) => Draft) {
  const old = draft.value
  if (!old) return
  edit(f)
  M.step(name, () => { draft.value = old })
}

// MARK: asking

/** The library as the server wants it. The order is always the same, so the model's provider can keep what it read. */
const shelf = () => M.library.value.albums.flatMap((a) => {
  const songs = a.songs.filter((s) => M.rating(s.id) !== 1 && M.artistRating(s.artistId) !== 1)
  const genre = [...new Set(songs.flatMap((s) => s.genres ?? []))].sort().slice(0, 3).join(', ')
  return songs.length ? [{ name: a.name, artist: a.artist, year: a.year, genre, songs: songs.map((s) => ({ id: s.id, title: s.title, artist: s.artist === a.artist ? '' : s.artist, seconds: s.seconds })) }] : []
})
/** Playlists a wish speaks of, as in "a similar vibe to Kitchen, loud". */
export function listsIn(text: string) {
  const t = ` ${fold(text)} `
  return M.lists.value.filter((l) => l.songs.length && fold(l.name).length > 3 && t.includes(` ${fold(l.name)} `)).slice(0, 3).map((l) => ({ name: l.name, songs: l.songs }))
}

const patience = 120_000, soon = (ms: number) => new Promise((r) => setTimeout(r, ms))
let run: { stop: AbortController; isSlow: boolean } | null = null

/** Writes a new draft from a description, or changes the one that's there. */
export async function compose(text: string): Promise<void> {
  text = text.trim()
  if (!text || isBusy.value) return
  const old = draft.value, before = asksAgain.value ? null : old
  const me: NonNullable<typeof run> = { stop: new AbortController(), isSlow: false }, { signal: stopped } = me.stop
  run = me
  const d: Draft = { ...(before ?? { name: '', understood: '', lacks: '', songs: [] }), turns: [...(before?.turns ?? []), { wish: text, added: [], gone: [] }] }
  batch(() => { trouble.value = null; phase.value = 'reading'; since.value = Date.now(); draft.value = d; asksAgain.value = false; heard.value = before ? 'Changing the playlist.' : 'Making a playlist. Reading your library.' })
  const turn = (f: (t: Turn) => Turn) => edit((x) => ({ ...x, turns: [...x.turns.slice(0, -1), f(x.turns.at(-1)!)] }))

  const take = (name: string, e: Said) => batch(() => {
    phase.value = 'writing'
    if (isLeaving.value && (name === 'add' || name === 'end')) { isLeaving.value = false; edit((x) => ({ ...x, songs: [] })) }
    if (name === 'understood' && e.text) { edit((x) => ({ ...x, understood: !before || before.list ? e.text! : x.understood })); heard.value = `Read as: ${e.text}` }
    else if (name === 'lacks' && e.text) edit((x) => ({ ...x, lacks: e.text! }))
    else if (name === 'name' && e.text) { if (!draft.value?.isNamed) { edit((x) => ({ ...x, name: e.text! })); heard.value = `Called ${e.text}.` } }
    else if (name === 'clear') { isLeaving.value = true; turn((t) => ({ ...t, gone: draft.value!.songs })) }
    else if (name === 'remove' && e.id) { const { id } = e; edit((x) => ({ ...x, songs: x.songs.filter((s) => s !== id) })); turn((t) => (t.added.includes(id) ? { ...t, added: t.added.filter((s) => s !== id) } : { ...t, gone: [...t.gone, id] })) }
    else if (name === 'add' && e.id && M.library.value.song(e.id)) {
      const { id, after } = e
      edit((x) => { const at = after === undefined ? x.songs.length : after === '' ? 0 : x.songs.indexOf(after) + 1 || x.songs.length; return x.songs.includes(id) ? x : { ...x, songs: x.songs.toSpliced(at, 0, id) } })
      turn((t) => (t.gone.includes(id) ? { ...t, gone: t.gone.filter((s) => s !== id) } : { ...t, added: [...t.added, id] }))
    }
  })
  if (before) edit((x) => ({ ...x, lacks: '' }))

  // The network brings songs in bunches. They go into the list one by one, at an even pace.
  const waits: [string, Said][] = []
  let isOver = false, failed: Trouble | null = null
  const pacing = (async () => {
    while (!stopped.aborted && (!isOver || waits.length)) {
      const next = waits.shift()
      if (!next) { await soon(25); continue }
      take(...next)
      if (next[0] === 'add') await soon(waits.length > 12 ? 30 : 90)
    }
  })()
  const timer = setTimeout(() => { if (!waits.length && phase.value === 'reading') { me.isSlow = true; me.stop.abort() } }, patience)
  try {
    const r = await fetch('compose', { method: 'POST', signal: stopped, headers: { 'X-Needle': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'playlist', wish: text, before: before?.turns.map((t) => t.wish) ?? [], name: before?.name ?? '', list: before?.songs ?? [], lists: listsIn(text), albums: shelf() }) })
    failed = r.ok && r.body ? await hear(r.body, (name, e) => waits.push([name, e])) : r.status === 429 ? 'busy' : r.status === 503 ? 'away' : r.status === 413 ? 'large' : r.status === 502 ? 'offline' : 'failed'
  } catch { failed = stopped.aborted ? null : 'offline' }
  isOver = true; clearTimeout(timer)
  await pacing
  if (me.isSlow) failed = 'slow'
  if (run !== me) return
  run = null
  batch(() => {
    take('end', {})
    phase.value = 'idle'
    const t = draft.value?.turns.at(-1), n = draft.value?.songs.length ?? 0, did = !!t && t.added.length + t.gone.length > 0, lacks = draft.value?.lacks
    if (stopped.aborted && !me.isSlow) { if (did) { turn((x) => ({ ...x, isStopped: true })); heard.value = `Stopped at ${count(n, 'song')}.` } }
    else if (!failed && !did) failed = 'nothing'
    if (failed) trouble.value = { kind: failed, wish: text, lacks }
    if (!did) {
      // Nothing came of it, so everything is as it was, and the words are back where they were typed.
      draft.value = old
      if (before) change.value = text; else { wish.value = text; asksAgain.value = !!old }
      return
    }
    if (before) { change.value = failed ? text : ''; heard.value ||= said(t) } else wish.value = ''
    if (!failed && !t.isStopped) heard.value = before ? said(t) : `Done. ${sum(M.songsOf(draft.value!))}. ${lacks ?? ''}`
    if (old) M.step('The change', () => { draft.value = old; trouble.value = null })
  })
  if (failed === 'away') void askAgain()
}
/** "4 added, 6 taken out" */
export const said = (t: Turn) => [t.added.length ? `${t.added.length} added` : '', t.gone.length ? `${t.gone.length} taken out` : ''].filter(Boolean).join(', ')
/** Ends it where it is. What has arrived stays. */
export function stop() { run?.stop.abort() }

interface Said { text?: string; id?: string; after?: string; code?: string }
/** Reads the server's events to the end. It answers with what went wrong, if something did. */
export async function hear(body: ReadableStream<Uint8Array>, take: (name: string, e: Said) => void): Promise<Trouble | null> {
  const reader = body.getReader(), text = new TextDecoder()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read()
    rest += text.decode(value, { stream: !done })
    const events = rest.split('\n\n')
    rest = events.pop()!
    for (const e of events) {
      const name = /^event: (.*)$/m.exec(e)?.[1], data = /^data: (.*)$/m.exec(e)?.[1]
      if (!name || !data) continue
      const said = JSON.parse(data) as Said
      if (name === 'done') return null
      if (name === 'error') return (['away', 'budget', 'busy', 'refused', 'large'] as const).find((c) => c === said.code) ?? 'failed'
      take(name, said)
    }
    if (done) return 'offline'
  }
}

/** Asks whether the server can still do this. */
export async function askAgain() { try { await whoAmI() } catch { /* no server, no news */ } }
setInterval(() => { if (!document.hidden && M.state.value === 'ready' && !isBusy.value) void askAgain() }, 120_000)

// MARK: what hands do to the draft

export function rename(name: string) { if (name.trim() && name.trim() !== draft.value?.name) step('Renaming', (d) => ({ ...d, name: name.trim(), isNamed: true })) }
export function remove(places: ReadonlySet<number>) { step('Removing', (d) => ({ ...d, songs: d.songs.filter((_, i) => !places.has(i)) })); M.say(`Removed ${count(places.size, 'song')}`, { undo: true }) }
export function move(places: ReadonlySet<number>, to: number) { step('Moving', (d) => ({ ...d, songs: moved(d.songs, places, to) })) }
export function insert(songs: readonly string[], at: number) { step('Adding', (d) => ({ ...d, songs: d.songs.toSpliced(at, 0, ...songs.filter((s) => !d.songs.includes(s))) })) }

function put(d: Draft | null, name: string) {
  const old = draft.value
  run = null; phase.value = 'idle'; isLeaving.value = false
  draft.value = d; trouble.value = null; change.value = ''; asksAgain.value = false
  if (old) M.step(name, () => { draft.value = old })
}
export function discard() { stop(); put(null, 'Discarding'); M.say('Draft discarded', { undo: true }) }
/** Writes the description again, with the words it began with. */
export function askAnew() { wish.value = draft.value?.turns[0]?.wish ?? ''; trouble.value = null; asksAgain.value = true }
/** Opens a saved playlist to change it in words. It only changes once that's saved. */
export function beginWith(l: M.List) { stop(); put({ name: l.name, understood: '', lacks: '', songs: [...l.songs], turns: [], isNamed: true, list: l.id }, 'Opening another playlist') }
/** Returns the playlist it went into. */
export function save(): string | null {
  const d = draft.value
  if (!d?.songs.length || isBusy.value) return null
  const l = d.list ? M.list(d.list) : undefined, on = isOn()
  let id: string, name = d.name || 'New playlist'
  if (l && !l.readOnly) { ({ id } = l); M.setList(id, name, d.songs); M.say('Saved', { undo: true }) } else {
    for (let n = 2; M.lists.value.some((x) => x.name === name); n++) name = `${d.name || 'New playlist'} ${n}`
    id = M.makeList(name, d.songs); M.say('Saved to your playlists')
  }
  if (on) M.followSource(d.songs, { kind: 'playlist', id, title: name })
  draft.value = null; trouble.value = null; change.value = ''; wish.value = ''
  return id
}
