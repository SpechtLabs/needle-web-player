// Playlists from a description. The server streams one song by song; it stays a draft here until somebody saves it.
import { batch, computed, effect, signal } from '@preact/signals'
import { canCompose, whoAmI } from './api.ts'
import { fold } from './library.ts'
import { moved } from './merge.ts'
import * as M from './model.ts'
import type { Source } from './queue.ts'
import { at, replace, showsPlayer } from './route.ts'
import { count, sum } from './say.ts'
import { recall, remember } from './store.ts'

/** One thing somebody asked for, and what came of it. `understood` and `lacks` are the model's words about a change. */
export interface Turn { wish: string; added: string[]; gone: string[]; isStopped?: boolean; understood?: string; lacks?: string; isMoved?: boolean }
/** `cut` is a page that was closed or loaded again in the middle. */
export type Kind = 'offline' | 'away' | 'budget' | 'busy' | 'refused' | 'large' | 'failed' | 'slow' | 'nothing' | 'cut'
/** `did` says whether songs came or went before it. Then they're kept, and it can go on from there. */
export interface Trouble { kind: Kind; wish: string; lacks?: string; did?: boolean }
export interface Draft {
  id: string; name: string; understood: string; lacks: string; songs: string[]; turns: Turn[]
  /** What's typed for the next change. */
  typed: string
  /** How long it should be, if somebody said so. */
  goal?: { minutes?: number; songs?: number }
  trouble?: Trouble
  /** It's being written. When that's still there after loading the page, it broke off. */
  isOpen?: boolean
  /** Given by hand, so the model doesn't name it again. */
  isNamed?: boolean
  /** A saved playlist that's being changed. */
  list?: string
  /** A description that waits until the one before it is written. */
  waits?: string
  /** Somebody has seen how the last wish ended. */
  isSeen?: boolean
}

/** Nothing has come of it yet. */
export const isBlank = (d: Draft) => !d.turns.length && !d.list
const newId = () => Date.now().toString(36)
/** Nothing came of the last wish: it goes back where it was typed. */
const back = (d: Draft, t: Trouble): Draft => ({ ...d, turns: d.turns.slice(0, -1), typed: t.wish, trouble: t })
const wasOpen = (d: Draft): Draft => {
  const t = d.turns.at(-1)
  if (!d.isOpen || !t) return { ...d, isOpen: false, isSeen: true }
  const did = t.added.length + t.gone.length > 0, trouble: Trouble = { kind: 'cut', wish: t.wish, did }
  return { ...(did ? { ...d, trouble } : back(d, trouble)), isOpen: false }
}
// Until 0.1.4 there was only one, without an id.
const old = recall<Draft | null>('draft', null), kept = [...recall<Draft[]>('drafts', []), ...(old ? [{ ...old, id: 'first', typed: '' }] : [])].map(wasOpen)
const lost = recall('wish', '').trim() ? undefined : kept.find((d) => isBlank(d) && !d.waits && d.trouble)
export const drafts = signal<readonly Draft[]>(kept.filter((d) => d !== lost))
export const find = (id: string) => drafts.value.find((d) => d.id === id)
/** The one on the page. */
export const draft = computed(() => (at.value.page === 'describe' ? find(at.value.id) : undefined))
/** `reading` the library, `choosing` from it until the first word comes back, `writing` while songs arrive. */
export const phase = signal<'idle' | 'reading' | 'choosing' | 'writing'>('idle')
export const isBusy = computed(() => phase.value !== 'idle')
/** The draft that's being written. There's one at a time. */
export const writing = signal('')
/** The list is there, and the server looks for more of it. */
export const isFilling = signal(false)
/** How many seconds the last descriptions took, the newest first. */
export const took = signal<readonly number[]>(recall<number[]>('took', []))
/** When the request went out. */
export const since = signal(0)
/** The description that's typed and not sent yet, and why it came back. */
export const wish = signal<string>(recall('wish', '') || lost?.typed || ''), trouble = signal<Trouble | null>(lost?.trouble ?? null)
/** The draft whose description is being written again. */
export const asksAgain = signal('')
/** What the last change brought, until the next one. */
export const brought = (d: Draft): ReadonlySet<string> => new Set(isChanged(d) ? d.turns.at(-1)?.added : [])
/** It has been changed in words, or it's a saved one, where every wish is a change. */
export const isChanged = (d: Draft) => d.turns.length > 1 || (!!d.list && d.turns.length > 0)
/** The old list stays, pale, until the first song of the new one is there. */
export const isLeaving = signal(false)
/** For screen readers only. */
export const heard = signal('')

effect(() => { remember('drafts', drafts.value); remember('draft', null) })
effect(() => remember('wish', wish.value))
effect(() => remember('took', took.value))
// Forgotten with everything else when somebody else signs in.
effect(() => { if (M.state.value === 'signedOut') { stop(); drafts.value = []; wish.value = ''; trouble.value = null } })

export const source = (d: Draft): Source => ({ kind: 'songs', id: `draft-${d.id}`, title: d.name || 'New playlist' })
export const isOn = (d: Draft) => M.isOn('songs', `draft-${d.id}`)
// It can be put on from the first song, and then what comes next is whatever is in the list by then.
let following = 0
effect(() => {
  void drafts.value
  clearTimeout(following)
  following = window.setTimeout(() => { const d = drafts.peek().find((x) => M.queue.peek().source?.id === `draft-${x.id}`); if (d?.songs.length && M.queue.peek().current) M.followSource(d.songs, source(d)) }, 250)
})

const edit = (id: string, f: (d: Draft) => Draft) => { drafts.value = drafts.value.map((d) => (d.id === id ? f(d) : d)) }
/** Puts one back as it was, also when it's gone by now. */
const restore = (d: Draft) => { if (find(d.id)) edit(d.id, () => d); else drafts.value = [d, ...drafts.value] }
/** The same, as something that can be taken back. */
function step(id: string, name: string, f: (d: Draft) => Draft) {
  const was = find(id)
  if (!was) return
  edit(id, f)
  M.step(name, () => restore(was))
}
export const type = (id: string, typed: string) => edit(id, (d) => ({ ...d, typed }))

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
const isHere = (id: string) => at.value.page === 'describe' && at.value.id === id && !showsPlayer.value

/** Writes a new draft. With the id of one, its description is written again, and the songs in it make room. */
export function compose(text: string, again = ''): Promise<void> {
  const was = again ? find(again) : undefined
  if (isBusy.value) { wait(text, was); return Promise.resolve() }
  return ask(text, was, was ? { ...was, name: '', understood: '', lacks: '', isNamed: false, waits: undefined, songs: [], turns: [] } : { id: newId(), name: '', understood: '', lacks: '', songs: [], turns: [], typed: '' }, false)
}
/** Changes a draft in words. */
export function change(d: Draft, text: string): Promise<void> { return ask(text, d, d, false) }
/** Goes on with a list that broke off, was stopped or is shorter than asked. */
export function goOn(d: Draft): Promise<void> { return d.turns.length ? ask(d.turns.at(-1)!.wish, d, d, true) : Promise.resolve() }

const unfinished = 'This broke off, and the list is how far it got. Finish it: keep the songs that are there, and add what\'s missing until it\'s what was asked for, also in length. It was: '

/** `was` is what's there now, `from` what the model builds on. */
async function ask(text: string, was: Draft | undefined, from: Draft, goesOn: boolean): Promise<void> {
  text = text.trim()
  if (!text || isBusy.value) return
  const { id } = from, isNew = !from.turns.length && !from.list, isFirst = isNew || (goesOn && !isChanged(from))
  const me: NonNullable<typeof run> = { stop: new AbortController(), isSlow: false }, { signal: stopped } = me.stop
  run = me
  const d: Draft = { ...from, typed: '', trouble: undefined, isSeen: false, goal: isNew ? undefined : from.goal, isOpen: true, turns: goesOn ? [...from.turns.slice(0, -1), { ...from.turns.at(-1)!, isStopped: false }] : [...from.turns, { wish: text, added: [], gone: [] }] }
  const turn = (f: (t: Turn) => Turn) => edit(id, (x) => ({ ...x, turns: [...x.turns.slice(0, -1), f(x.turns.at(-1)!)] }))
  const size = (x?: Turn) => (x ? x.added.length + x.gone.length : 0), began = size(d.turns.at(-1))
  batch(() => {
    trouble.value = null; isFilling.value = false; phase.value = 'reading'; writing.value = id; since.value = Date.now(); asksAgain.value = ''
    if (was) edit(id, () => d); else drafts.value = [d, ...drafts.value]
    heard.value = isFirst ? 'Making a playlist. Reading your library.' : 'Changing the playlist.'
    if (at.value.page === 'describe' && !at.value.id) replace('describe', id)
  })

  let lacks = '', isNewList = false
  const take = (name: string, e: Said) => batch(() => {
    const now = find(id)
    if (!now) return
    if (name === 'choosing') { phase.value = 'choosing'; heard.value = 'Choosing songs.'; return }
    if (name === 'more') { isFilling.value = true; return }
    phase.value = 'writing';
    if (isLeaving.value && (name === 'add' || name === 'end')) { isLeaving.value = false; edit(id, (x) => ({ ...x, songs: [] })) }
    if (name === 'understood' && e.text) {
      if (isNew) edit(id, (x) => ({ ...x, understood: e.text! })); else if (!isFirst) turn((t) => ({ ...t, understood: e.text! }))
      heard.value = `Read as: ${e.text}`
    } else if (name === 'lacks' && e.text) { lacks = e.text; edit(id, (x) => ({ ...x, lacks })) }
    else if (name === 'length') edit(id, (x) => ({ ...x, goal: { minutes: e.minutes, songs: e.songs } }))
    else if (name === 'name' && e.text) { if (!now.isNamed && !goesOn) { edit(id, (x) => ({ ...x, name: e.text! })); heard.value = `Called ${e.text}.` } }
    else if (name === 'clear') {
      isLeaving.value = true
      isNewList = true; turn((t) => ({ ...t, gone: now.songs }))
    } else if (name === 'remove' && e.id) { const r = e.id; edit(id, (x) => ({ ...x, songs: x.songs.filter((s) => s !== r) })); turn((t) => (t.added.includes(r) ? { ...t, added: t.added.filter((s) => s !== r) } : { ...t, gone: [...t.gone, r] })) }
    else if (name === 'add' && e.id && M.library.value.song(e.id)) {
      const { id: s, after } = e
      edit(id, (x) => { const i = after === undefined ? x.songs.length : after === '' ? 0 : x.songs.indexOf(after) + 1 || x.songs.length; return x.songs.includes(s) ? x : { ...x, songs: x.songs.toSpliced(i, 0, s) } })
      turn((t) => (t.gone.includes(s) ? { ...t, gone: t.gone.filter((x) => x !== s) } : { ...t, added: [...t.added, s] }))
    }
  })

  // The network brings songs in bunches. They go into the list one by one, at an even pace.
  const waits: [string, Said][] = []
  let isOver = false, failed: Kind | null = null
  const pacing = (async () => {
    while (!stopped.aborted && (!isOver || waits.length)) {
      const next = waits.shift()
      if (!next) { await soon(25); continue }
      take(...next)
      if (next[0] === 'add') await soon(waits.length > 12 ? 30 : 90)
    }
  })()
  const timer = setTimeout(() => { if (!waits.length && (phase.value === 'reading' || phase.value === 'choosing')) { me.isSlow = true; me.stop.abort() } }, patience)
  try {
    const before = from.turns.map((t) => t.wish)
    const r = await fetch('compose', { method: 'POST', signal: stopped, headers: { 'X-Needle': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'playlist', wish: goesOn ? unfinished + text : text, before: goesOn ? before.slice(0, -1) : before, name: from.name, list: from.songs, lists: listsIn(text), albums: shelf(), ...(goesOn ? { goesOn, ...from.goal } : {}) }) })
    failed = r.ok && r.body ? await hear(r.body, (name, e) => waits.push([name, e])) : r.status === 429 ? 'busy' : r.status === 503 ? 'away' : r.status === 413 ? 'large' : r.status === 502 ? 'offline' : 'failed'
  } catch { failed = stopped.aborted ? null : 'offline' }
  isOver = true; clearTimeout(timer)
  await pacing
  if (me.isSlow) failed = 'slow'
  if (run !== me) return
  run = null
  batch(() => {
    take('end', {})
    phase.value = 'idle'; writing.value = ''; isFilling.value = false
    const now = find(id)
    if (!now) return
    const t = now.turns.at(-1)!, n = now.songs.length, isMoved = !isFirst && otherOrder(was?.songs ?? [], now.songs), came = size(t) !== began || isMoved, did = came || (goesOn && began > 0), isStopped = stopped.aborted && !me.isSlow
    if (!isStopped && !failed && !came && !goesOn) failed = 'nothing'
    const wrong: Trouble | undefined = failed ? { kind: failed, wish: text, lacks, did } : undefined
    if (did) {
      edit(id, (x) => ({ ...x, isOpen: false, trouble: wrong }))
      if (isStopped) turn((x) => ({ ...x, isStopped: true }))
      // Something else altogether, so the old sentence doesn't describe it any more. Another order of it is still the same list.
      if (isNewList && was && was.songs.filter((s) => now.songs.includes(s)).length < was.songs.length / 2) edit(id, (x) => ({ ...x, understood: t.understood ?? x.understood, lacks }))
      if (isMoved) turn((x) => ({ ...x, isMoved }))
      heard.value = isStopped ? `Stopped at ${count(n, 'song')}.` : failed ? '' : isFirst ? `Done. ${sum(M.songsOf(now))}. ${lacks}` : `${t.understood ?? ''} ${said({ ...t, isMoved })}. ${lacks}`
      if (isNew && !isStopped && !failed) took.value = [Math.round((Date.now() - since.value) / 1000), ...took.value].slice(0, 3)
      if (was && !isBlank(was)) M.step(goesOn ? 'Going on' : 'The change', () => restore(was))
      if (isNew && wish.value.trim() === text) wish.value = ''
    } else {
      // Nothing came of it, so everything is as it was, and the words are back where they were typed.
      heard.value = isStopped ? 'Stopped. Nothing has changed.' : ''
      // So are those of one that had to wait, unless the field has others by now.
      if (!isNew || (wish.value.trim() && wish.value.trim() !== text)) edit(id, () => ({ ...(was ?? from), waits: undefined, typed: text, trouble: wrong }))
      else {
        wish.value = text; trouble.value = wrong ?? null
        if (was && !isBlank(was)) { edit(id, () => was); if (isHere(id)) asksAgain.value = id } else { drafts.value = drafts.value.filter((x) => x.id !== id); if (at.value.page === 'describe' && at.value.id === id) replace('describe') }
      }
    }
    if (isHere(id) || (!did && at.value.page === 'describe' && !at.value.id) || isStopped) return
    // It's finished behind somebody's back, so it says so wherever they are.
    const name = now.name || 'Your playlist', to = find(id) ? id : ''
    M.say(!failed ? (isFirst ? `${name} is ready, ${count(n, 'song')}` : `${name} is changed`) : did ? `${name} broke off at ${count(n, 'song')}` : isNew ? "The playlist you described didn't come about" : `The change to ${name} didn't go through`, { open: ['describe', to] })
  })
  if (failed === 'away') void askAgain()
}
/** The songs in both stand in another order. */
function otherOrder(a: string[], b: string[]): boolean {
  const inA = new Set(a), inB = new Set(b), left = a.filter((s) => inB.has(s)), right = b.filter((s) => inA.has(s))
  return left.some((s, i) => s !== right[i])
}
/** "4 added, 6 taken out, in another order" */
export const said = (t: Turn) => !t.added.length && !t.gone.length && t.isMoved ? 'The same songs in another order' : [t.added.length ? `${t.added.length}\u00a0added` : '', t.gone.length ? `${t.gone.length}\u00a0taken\u00a0out` : '', t.isMoved ? 'in another order' : ''].filter(Boolean).join(', ')
// MARK: one after the other

// What waits is started by the window it was typed in, also after loading that again.
const mine = new Set<string>(JSON.parse(sessionStorage.getItem('needle.mine') ?? '[]') as string[])
function wait(text: string, was?: Draft) {
  text = text.trim()
  if (!text) return
  const d: Draft = was ? { ...was, waits: text } : { id: newId(), name: '', understood: '', lacks: '', songs: [], turns: [], typed: '', waits: text }
  mine.add(d.id); try { sessionStorage.setItem('needle.mine', JSON.stringify([...mine])) } catch { /* full or forbidden */ }
  batch(() => {
    if (was) edit(d.id, () => d); else drafts.value = [d, ...drafts.value]
    wish.value = ''; trouble.value = null; asksAgain.value = ''
    if (at.value.page === 'describe' && !at.value.id) replace('describe', d.id)
  })
}
export function start(d: Draft) { if (d.waits && !isBusy.value) void compose(d.waits, d.id) }
/** It doesn't wait any longer, and its words go back into the field. */
export function takeBack(d: Draft) {
  batch(() => {
    wish.value = d.waits ?? ''
    if (isBlank(d)) { drafts.value = drafts.value.filter((x) => x.id !== d.id); if (at.value.id === d.id) replace('describe') } else { edit(d.id, (x) => ({ ...x, waits: undefined })); asksAgain.value = d.id }
  })
}
effect(() => {
  if (isBusy.value || M.state.value !== 'ready' || !canCompose.value || drafts.value.some((d) => d.isOpen)) return
  const next = drafts.value.findLast((d) => d.waits && mine.has(d.id))
  if (next) queueMicrotask(() => { const d = find(next.id); if (d) start(d) })
})

// Another window of this browser has the same drafts. What it did to them counts here too, except for the one that's
// being written here.
let stale = 0
addEventListener('storage', (e) => {
  if (e.key !== 'needle.drafts' || !e.newValue) return
  const theirs = JSON.parse(e.newValue) as Draft[], here = find(writing.value)
  drafts.value = here ? (theirs.some((d) => d.id === here.id) ? theirs.map((d) => (d.id === here.id ? here : d)) : [here, ...theirs]) : theirs
  // A window that was closed in the middle says nothing more.
  clearTimeout(stale)
  if (drafts.value.some((d) => d.isOpen && d.id !== writing.value)) stale = window.setTimeout(() => { drafts.value = drafts.value.map((d) => (d.isOpen && d.id !== writing.value ? wasOpen(d) : d)) }, 120_000)
})
/** It's being written in another window. */
export const isElsewhere = (d: Draft) => !!d.isOpen && writing.value !== d.id

/** Ends it where it is. What has arrived stays. */
export function stop() { run?.stop.abort() }

interface Said { text?: string; id?: string; after?: string; code?: string; minutes?: number; songs?: number }
/** Reads the server's events to the end. It answers with what went wrong, if something did. */
export async function hear(body: ReadableStream<Uint8Array>, take: (name: string, e: Said) => void): Promise<Kind | null> {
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

// MARK: what hands do to a draft

export function rename(d: Draft, name: string) { if (name.trim() && name.trim() !== d.name) step(d.id, 'Renaming', (x) => ({ ...x, name: name.trim(), isNamed: true })) }
export function remove(d: Draft, places: ReadonlySet<number>) { step(d.id, 'Removing', (x) => ({ ...x, songs: x.songs.filter((_, i) => !places.has(i)) })); M.say(`Removed ${count(places.size, 'song')}`, { undo: true }) }
export function move(d: Draft, places: ReadonlySet<number>, to: number) { step(d.id, 'Moving', (x) => ({ ...x, songs: moved(x.songs, places, to) })) }
export function insert(d: Draft, songs: readonly string[], i: number) { step(d.id, 'Adding', (x) => ({ ...x, songs: x.songs.toSpliced(i, 0, ...songs.filter((s) => !x.songs.includes(s))) })) }

export function discard(d: Draft) {
  if (writing.value === d.id) { stop(); run = null; phase.value = 'idle'; writing.value = ''; isLeaving.value = false }
  const was = { ...d, isOpen: false }
  drafts.value = drafts.value.filter((x) => x.id !== d.id)
  M.step('Discarding', () => restore(was)); M.say('Draft discarded', { undo: true })
}
/** Writes the description again, with the words it began with. */
export function askAnew(d: Draft) { wish.value = d.turns[0]?.wish ?? ''; trouble.value = null; asksAgain.value = d.id }
/** Opens a saved playlist to change it in words. It only changes once that's saved. Returns the draft's id. */
export function beginWith(l: M.List): string {
  const there = drafts.value.find((d) => d.list === l.id)
  // What was said about the playlist isn't about its draft.
  M.message.value = null
  if (there) return there.id
  const id = newId()
  drafts.value = [{ id, name: l.name, understood: l.comment, lacks: '', songs: [...l.songs], turns: [], typed: '', isNamed: true, list: l.id }, ...drafts.value]
  return id
}
/** A saved playlist that was opened for a change and left as it was. */
export const isUntouched = (d: Draft) => { const l = d.list ? M.list(d.list) : undefined; return !!l && !d.turns.length && d.name === l.name && d.songs.length === l.songs.length && d.songs.every((s, i) => l.songs[i] === s) }
/** Everything nobody has saved or discarded yet, the newest first. A playlist that was only opened for a change isn't among it. */
export const unsaved = computed(() => drafts.value.filter((d) => d.typed || d.trouble || !isUntouched(d)))
export const canSave = (d: Draft) => d.songs.length > 0 && !d.isOpen && !d.waits
/** What's left to do with one that came to nothing, or to less. */
export const rest = (d: Draft) => (isBusy.value || !canCompose.value || d.isOpen || d.waits || !d.trouble ? null : d.trouble.did ? 'Go on' : d.typed ? 'Retry' : null)
export function finishRest(d: Draft) { void (d.trouble?.did ? goOn(d) : isBlank(d) ? compose(d.typed, d.id) : change(d, d.typed)) }
/** The pages where everything that isn't saved stands already. */
export const hasThem = (page: string) => page === 'home' || page === 'playlists' || page === 'describe'
/** Somebody went somewhere that doesn't show it, so it's said once where it is. */
const reminded = new Map<string, string>()
export function remind(id: string, name: (d: Draft) => string) {
  const d = drafts.peek().find((x) => x.id === id), { page } = at.peek()
  if (!d || !canSave(d) || isUntouched(d) || reminded.get(id) === d.songs.join() || M.message.peek() || hasThem(page)) return
  reminded.set(id, d.songs.join())
  M.say(name(d), { open: ['describe', id], save: id })
}
/** Somebody saw how it ended, and scrolls on or leaves. */
export const seen = (id: string) => { const d = drafts.peek().find((x) => x.id === id); if (d && !d.isSeen && !d.isOpen && d.turns.length) edit(id, (x) => ({ ...x, isSeen: true })) }
export function leave(id: string) { seen(id); const d = drafts.peek().find((x) => x.id === id); if (d && !d.typed && !d.trouble && writing.peek() !== id && isUntouched(d)) drafts.value = drafts.peek().filter((x) => x.id !== id) }
/** Returns the playlist it went into. */
export function save(d: Draft): string | null {
  if (!d.songs.length || d.isOpen) return null
  const l = d.list ? M.list(d.list) : undefined, on = isOn(d)
  let id: string, name = d.name || 'New playlist'
  if (l && !l.readOnly) { ({ id } = l); M.setList(id, name, d.songs, d.understood); M.say('Saved', { undo: true }) } else {
    for (let n = 2; M.lists.value.some((x) => x.name === name); n++) name = `${d.name || 'New playlist'} ${n}`
    id = M.makeList(name, d.songs, d.understood); M.say('Saved to your playlists')
  }
  if (on) M.followSource(d.songs, { kind: 'playlist', id, title: name })
  drafts.value = drafts.value.filter((x) => x.id !== d.id)
  return id
}
