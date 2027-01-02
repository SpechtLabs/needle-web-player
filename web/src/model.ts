// What the page knows and what can be done with it.
import { batch, computed, effect, signal, untracked, type Signal } from '@preact/signals'
import * as api from './api.ts'
import { Library, newest, type Album, type Song } from './library.ts'
import * as K from './marks.ts'
import * as Live from './live.ts'
import { merge, moved, same } from './merge.ts'
import { Player } from './player.ts'
import * as Q from './queue.ts'
import { at, open, renamePage, replace, type Page } from './route.ts'
import { count } from './say.ts'
import type { Quality } from './sound.ts'
import { steered, steerState, type Steer } from './steer.ts'
import { Taste, type Picks } from './taste.ts'
import { forgetAll, read, recall, remember, wipe, write } from './store.ts'

export const user = signal<string | null>(null)
export const state = signal<'starting' | 'signedOut' | 'reading' | 'ready'>('starting')
export const isOffline = signal(false)
/** Songs read so far, while the library comes in for the first time. */
export const progress = signal(0)
export const library = signal(new Library())
const own = new Player()

const problem = (e: unknown) => {
  if (!(e instanceof api.ApiError)) { console.error(e); return }
  if (e.kind === 'signedOut') { state.value = 'signedOut'; own.pause() }
  if (e.kind === 'offline') isOffline.value = true
}

// MARK: messages and undo

/** `open` is a page with what it's about. */
export interface Message { text: string; undo?: boolean; again?: string[]; open?: [Page, string]; /** A draft that isn't saved. */ save?: string }
export const message = signal<Message | null>(null)
/** Songs that just arrived somewhere. Their rows are marked for a moment. */
export const fresh = signal<ReadonlySet<string>>(new Set())
let fading = 0, fadingFresh = 0
export function say(text: string, more: Omit<Message, 'text'> = {}) {
  message.value = { text, ...more }
  clearTimeout(fading)
  fading = window.setTimeout(() => { message.value = null }, more.undo || more.again || more.open ? 9000 : 5000)
}
function mark(songs: readonly string[]) {
  fresh.value = new Set(songs)
  clearTimeout(fadingFresh)
  fadingFresh = window.setTimeout(() => { fresh.value = new Set() }, 1800)
}

interface Step { name: string; back: () => void; isQueue?: boolean }
const steps: Step[] = []
export const canUndo = signal(false)
export function step(name: string, back: () => void, isQueue = false) { steps.push({ name, back, isQueue }); if (steps.length > 50) steps.shift(); canUndo.value = true }
/** What was done to one queue can't be taken back in another. */
function forgetSteps() { steps.splice(0, steps.length, ...steps.filter((s) => !s.isQueue)); canUndo.value = steps.length > 0 }
export function undo() {
  const s = steps.pop()
  canUndo.value = steps.length > 0
  if (!s) { say('Nothing to take back'); return }
  s.back(); say(`${s.name} taken back`)
}

// MARK: queue

export type Repeat = 'off' | 'all' | 'one'
const ownQueue = signal<Q.Queue>(Q.empty), ownRepeat = signal<Repeat>('off')
/** The needle somewhere else that's controlled from here. Nil means what's shown is what plays in this page. */
export const far = signal<{ id: string; name: string; kind: Live.Kind; isKnown: boolean } | null>(null)
// What plays there, as far as it's known here. Changes show at once and are sent after.
const farQueue = signal<Q.Queue>(Q.empty), farRepeat = signal<Repeat>('off'), farPlaying = signal(false), farWaiting = signal(false), farTime = signal(0), farVolume = signal<number | null>(null)
/** A signal that stands for one of two, depending on where the music is. */
const either = <T>(here: Signal<T>, there: Signal<T>, sent?: (v: T) => void) => ({
  get value() { return far.value ? there.value : here.value },
  set value(v: T) { if (far.peek()) { there.value = v; sent?.(v) } else here.value = v },
  peek: () => (far.peek() ? there : here).peek(),
})
export const queue = either(ownQueue, farQueue, () => arrangeThere())
export const repeat = either(ownRepeat, farRepeat, (r) => ask({ do: 'repeat', repeat: r }))
/** Everything the pages need of the player, wherever it is. */
export const player = {
  playing: either(own.playing, farPlaying), waiting: either(own.waiting, farWaiting), time: either(own.time, farTime),
  /** Only known here. */
  stream: computed(() => (far.value ? null : own.stream.value)),
  /** Null if the other device has no volume of its own. */
  volume: computed(() => (far.value ? farVolume.value : own.volume.value)),
  setVolume(v: number) { if (far.peek()) { farVolume.value = v; clearTimeout(louder); louder = window.setTimeout(() => ask({ do: 'volume', volume: v }), 80) } else own.setVolume(v) },
  seek(to: number) { if (far.peek()) { runFrom(Math.min(Math.max(0, to), Math.max(0, (song.value?.seconds ?? 1) - 1))); ask({ do: 'seek', position: farTime.peek() }) } else own.seek(to) },
  play() { if (far.peek()) { farPlaying.value = true; runFrom(farTime.peek()); ask({ do: 'resume' }) } else own.play() },
  pause() { if (far.peek()) { runFrom(farTime.peek()); farPlaying.value = false; ask({ do: 'pause' }) } else own.pause() },
  /** What sounds in this page, for a test to listen to. */
  get song() { return own.song }, get elements() { return own.elements }, get lead() { return own.lead },
}
let louder = 0
export const song = computed(() => { const c = queue.value.current; return c ? library.value.song(c.song) : undefined })
export const nextSong = computed(() => { const n = Q.next(queue.value); return n && library.value.song(n.song) })
export const isNow = (id: string) => queue.value.current?.song === id
export const isOn = (kind: Q.Source['kind'], id: string) => { const q = queue.value; return !!q.current && q.source?.kind === kind && q.source.id === id }

function change(name: string, to: Q.Queue, undoable = true) {
  const old = queue.value
  if (to === old) return
  queue.value = to
  if (undoable) step(name, () => { queue.value = Q.bringBack(queue.value, old) }, true)
}
/** Makes the player follow the queue. */
function begin(play = true) {
  const s = song.value
  if (far.peek()) { farPlaying.value = play && !!s; runFrom(0); putOnThere(play); return }
  if (s) own.load(s, play); else own.clear()
}

export const plays = (s: Q.Source) => isOn(s.kind, s.id) && player.playing.value
/** What the large button of a page does: puts it on, and once it's on, pauses it and goes on where it was. */
export const playOrPause = (s: Q.Source, songs: readonly string[]) => { if (isOn(s.kind, s.id)) toggle(); else put(s, songs) }
export function put(source: Q.Source, songs: readonly string[], from = 0) {
  if (!songs.length) return
  change('Putting on', Q.put(queue.value, source, songs, from), queue.value.current !== null)
  heard(source); begin()
}
export function shuffle(source: Q.Source, songs: readonly string[]) {
  if (!songs.length) return
  change('Shuffling', Q.putShuffled(queue.value, source, songs), queue.value.current !== null)
  heard(source); begin()
}
/** What's on comes from a list that has changed since, or was given a place of its own. */
export function followSource(songs: readonly string[] | null, source: Q.Source) { const q = songs ? Q.follow(queue.value, songs) : queue.value; queue.value = { ...q, source } }
export function playNow(id: string) {
  const from = queue.value.source, was = queue.value.current
  queue.value = Q.playNow(queue.value, id); begin()
  const after = Q.next(queue.value) ? (queue.value.added.length ? ', then your queue' : from ? `, then back to ${from.title}` : '') : ''
  if (was) say(`Playing now${after}`)
}
export function playNext(songs: readonly string[]) {
  const first = !queue.value.current
  change('Play next', Q.playNext(queue.value, songs)); mark(songs)
  if (first) begin(false)
  say(first ? 'Ready. Press play when you like' : songs.length === 1 ? 'Plays next' : `${songs.length} songs play next`, { undo: true })
}
export function addToQueue(songs: readonly string[], place?: number) {
  const n = queue.value.added.length, first = !queue.value.current
  change('Adding', Q.addToQueue(queue.value, songs, place)); mark(songs)
  if (first) begin(false)
  say(first ? 'Ready. Press play when you like' : n ? `Added to the queue, after ${count(n, 'song')}` : 'Added to the queue', { undo: true })
}
export function removeFromQueue(keys: readonly number[]) { change('Removing', Q.remove(queue.value, new Set(keys))); say(`Removed ${count(keys.length, 'song')} from what's next`, { undo: true }) }
export function moveInQueue(keys: readonly number[], to: 'added' | 'rest', index: number) { change('Moving', Q.move(queue.value, keys, to, index)) }
export function clearQueue() { change('Clearing', Q.clearAdded(queue.value)); say('Queue cleared', { undo: true }) }
export function jump(key: number) { queue.value = Q.go(queue.value, key); begin() }
export function setShuffled(on: boolean) { queue.value = Q.setShuffled(queue.value, on); say(on ? "What's left is shuffled" : 'Back in order') }

export function toggle() { if (!song.value) return; if (player.playing.value) player.pause(); else if (far.value || own.song) player.play(); else begin() }
export function skip() {
  if (far.peek()) { const q = farQueue.peek(); if (Q.next(q)) { farQueue.value = Q.forward(q); runFrom(0) } ask({ do: 'next' }); return }
  if (Q.next(queue.value)) { queue.value = Q.forward(queue.value); begin() }
  else if (repeat.value !== 'off') { queue.value = Q.startOver(queue.value); begin() }
  else if (song.value) { player.pause(); player.seek(0) }
}
export function previous() {
  if (far.peek()) { const q = farQueue.peek(); if (farTime.peek() <= 3 && q.played.length) farQueue.value = Q.back(q); runFrom(0); ask({ do: 'previous' }); return }
  if (player.time.value > 3 || !queue.value.played.length) { player.seek(0); return }
  queue.value = Q.back(queue.value); begin()
}

// What follows is about the music in this page, also while another device is being controlled.
let failures = 0
const beginHere = (play = true, at = 0) => { const c = ownQueue.peek().current, s = c && library.peek().song(c.song); if (s) own.load(s, play, at); else own.clear() }
function goOn() {
  if (Q.next(ownQueue.value)) { ownQueue.value = Q.forward(ownQueue.value); beginHere() }
  else if (ownRepeat.value !== 'off') { ownQueue.value = Q.startOver(ownQueue.value); beginHere() }
  else if (own.song) { own.pause(); own.seek(0) }
}
function goBack() {
  if (own.time.value > 3 || !ownQueue.value.played.length) { own.seek(0); return }
  ownQueue.value = Q.back(ownQueue.value); beginHere()
}
own.onAdvance = () => { failures = 0; stopListening(); const q = ownQueue.value; ownQueue.value = ownRepeat.value === 'one' ? q : Q.next(q) ? Q.forward(q) : Q.startOver(q) }
own.onEnd = () => {
  stopListening()
  if (ownRepeat.value === 'one') beginHere()
  else if (Q.next(ownQueue.value) || ownRepeat.value === 'all') goOn()
  else { own.pause(); own.seek(0) }
}
own.onFail = (s) => {
  const goesOn = ++failures < 4 && !!Q.next(ownQueue.value)
  say(goesOn ? `Couldn't play ${s.title}, so on to the next one` : `Couldn't play ${s.title}`)
  if (goesOn && own.playing.value) goOn(); else own.pause()
  void refresh()
}

// MARK: other devices

/** What's asked of the other device last. What it says before it did that is old. */
let asked = 0, askedAt = 0
function ask(w: Live.Wish) {
  const f = far.peek()
  if (!f) return
  askedAt = Date.now()
  asked = Live.ask(f.id, w, () => { if (far.peek()?.id === f.id) { asked = 0; say(`${f.name} didn't answer`); Live.follow(f.id) } })
}
// A change to the queue and the press on play that belongs to it are one thing, so it's sent when both have happened.
let waitsToSend: { play: boolean } | 'order' | null = null
function later(what: { play: boolean } | 'order') {
  const first = !waitsToSend
  if (what !== 'order' || first) waitsToSend = what
  if (first) queueMicrotask(() => {
    const w = waitsToSend, q = Live.pack(farQueue.peek())
    waitsToSend = null
    if (w === 'order') ask({ do: 'arrange', queue: q }); else if (w) ask({ do: 'play', queue: q, position: farTime.peek(), playing: w.play })
  })
}
const arrangeThere = () => later('order'), putOnThere = (play: boolean) => later({ play })

let ran = { from: 0, at: 0 }
/** The other device's place in the song, counted here until it says something new. */
function runFrom(seconds: number) { ran = { from: seconds, at: performance.now() }; farTime.value = seconds }
setInterval(() => { if (far.peek() && farPlaying.peek() && !farWaiting.peek()) farTime.value = Math.min(song.peek()?.seconds ?? 0, ran.from + (performance.now() - ran.at) / 1000) }, 250)

export const devices = Live.others
/** Another device that plays while this one is quiet. */
export const elsewhere = computed(() => (far.value || own.playing.value ? undefined : devices.value.find((d) => d.now?.playing)))

/** From now on everything here is about that device. Music that plays here goes along, unless something plays there already. */
export function control(d: Live.Device) {
  if (far.peek()?.id === d.id) return
  const q = ownQueue.peek(), takes = !far.peek() && own.playing.peek() && !d.now?.playing && q.current, at = own.time.peek()
  own.pause(); forgetSteps()
  batch(() => {
    far.value = { id: d.id, name: d.name, kind: d.kind, isKnown: !!takes }
    farQueue.value = takes ? q : Q.empty; farRepeat.value = 'off'; farPlaying.value = !!takes; farWaiting.value = false; farVolume.value = null; runFrom(takes ? at : 0)
  })
  asked = 0; Live.follow(d.id)
  if (takes) putOnThere(true)
}
/** Back to this page. The other device plays on. */
export function controlHere(silent = false) {
  const f = far.peek()
  if (!f) return
  forgetSteps(); far.value = null; Live.follow('')
  if (!silent) say('Back to this browser')
}
/** Brings the music from the other device into this page, at the same second. */
export function bringHere() {
  const f = far.peek(), q = farQueue.peek(), at = farTime.peek(), play = farPlaying.peek()
  if (!f || !q.current) return
  ask({ do: 'pause' })
  controlHere(true); ownQueue.value = q; beginHere(play, at)
  say(`Brought here from ${f.name}`)
}

const phase = () => (own.waiting.peek() && own.playing.peek() ? 'waiting' : own.playing.peek() ? 'playing' : ownQueue.peek().current ? 'paused' : 'stopped')
const did: Record<string, number> = {}
function linkUp() {
  Live.link({
    brief: () => { const c = ownQueue.peek().current, s = c && library.peek().song(c.song); return s ? { song: s.id, title: s.title, artist: s.artist, playing: own.playing.peek() } : null },
    state: () => ({ v: 1, phase: phase(), position: own.time.peek(), repeat: ownRepeat.peek(), volume: own.volume.peek(), done: { ...did }, queue: Live.pack(ownQueue.peek()) }),
    wish: (from, n, w) => {
      did[from] = n
      if (w.do === 'play') { stopListening(true); ownQueue.value = Live.unpack(w.queue); if (ownQueue.peek().source) heard(ownQueue.peek().source!); beginHere(w.playing, w.position) }
      else if (w.do === 'arrange') { const was = ownQueue.peek().current; ownQueue.value = Q.bringBack(ownQueue.peek(), Live.unpack(w.queue)); if (!was) beginHere(false) }
      else if (w.do === 'resume') { if (own.song) own.play(); else beginHere() }
      else if (w.do === 'pause') own.pause()
      else if (w.do === 'next') goOn()
      else if (w.do === 'previous') goBack()
      else if (w.do === 'seek') own.seek(w.position)
      else if (w.do === 'repeat') ownRepeat.value = w.repeat
      else if (w.do === 'volume') own.setVolume(Math.min(1, Math.max(0, w.volume)))
      Live.tell()
    },
    heard: (from, s, later) => {
      const f = far.peek()
      if (f?.id !== from || (!Live.knows(s, asked) && Date.now() - askedAt < 5000)) return
      batch(() => {
        if (!f.isKnown) far.value = { ...f, isKnown: true }
        farQueue.value = Live.unpack(s.queue); farRepeat.value = s.repeat; farPlaying.value = s.phase === 'playing' || s.phase === 'waiting'; farWaiting.value = s.phase === 'waiting'; farVolume.value = s.volume ?? null
        runFrom(s.position + later)
      })
    },
    gone: (id) => { const f = far.peek(); if (f?.id === id) { controlHere(true); say(`${f.name} is gone. Back to this browser`) } },
  })
  // Whatever changes here is news for the others. The place in the song only is when it jumps.
  effect(() => { void ownQueue.value; void own.playing.value; void own.waiting.value; void ownRepeat.value; void own.volume.value; void library.value; Live.tell() })
  let last = { time: 0, at: 0 }
  effect(() => { const t = own.time.value, now = performance.now(), gone = untracked(() => own.playing.value) ? (now - last.at) / 1000 : 0; if (Math.abs(t - last.time - gone) > 1.5) Live.tell(); last = { time: t, at: now } })
}

// MARK: what was put on, on this device only

interface Heard { source: Q.Source; at: number }
export const lately = signal<Heard[]>([])
export const songsLately = signal<string[]>([])
function heard(source: Q.Source) {
  if (source.kind === 'songs') return
  lately.value = [{ source, at: Date.now() }, ...lately.value.filter((h) => h.source.kind !== source.kind || h.source.id !== source.id)].slice(0, 40)
}

// MARK: hearts, ratings, plays

export const hearts = signal<K.Hearts>(K.noHearts)
export const isLoved = (id: string) => K.isLoved(hearts.value, id)
export const lovedSongs = computed(() => K.lovedIds(hearts.value).flatMap((id) => library.value.song(id) ?? []))
export const favorites: Q.Source = { kind: 'songs', id: 'favorites', title: 'Favorites' }, mix: Q.Source = { kind: 'songs', id: 'picks', title: 'Picked for today' }
export function love(songs: readonly string[], on: boolean, silent = false) {
  const now = Date.now()
  hearts.value = songs.reduce((h, id, i) => K.setHeart(h, on, id, now + i), hearts.value)
  if (!silent) say(on ? 'Added to Favorites' : 'Removed from Favorites')
  sendMarks()
}

/** Ratings on their way to the server, and those it has while the library still shows the ones from before. Zero takes one away. */
interface Ratings { waiting: Record<string, number>; sent: Record<string, number>; /** What the server has for artists. */ artists?: Record<string, number> }
const ratings = signal<Ratings>({ waiting: {}, sent: {} })
export const rating = (id: string) => ratings.value.waiting[id] ?? ratings.value.sent[id] ?? library.value.song(id)?.rating ?? 0
export const artistRating = (id: string) => ratings.value.waiting[id] ?? ratings.value.sent[id] ?? ratings.value.artists?.[id] ?? 0
const wait = (all: [string, number][]) => { ratings.value = { ...ratings.value, waiting: { ...ratings.value.waiting, ...Object.fromEntries(all) } } }
export function rate(songs: readonly string[], stars: number) {
  wait(songs.filter((id) => rating(id) !== stars).map((id) => [id, stars]))
  say(stars ? `Rated ${count(stars, 'star')}` : 'Rating removed')
  sendMarks()
}

/** Suggests songs, or an artist, more, less or never. The stars on the server say it, so every device knows. */
export function steer(songs: readonly string[], artist: { id: string; name: string } | null, to: Steer) {
  const ids = artist ? [artist.id] : songs, now = artist ? artistRating : rating, before = new Set(ids.map(now))
  const stars = steered(before.size === 1 ? [...before][0]! : 0, to)
  wait(ids.map((id): [string, number] => [id, steered(now(id), to)]).filter(([id, n]) => now(id) !== n))
  say(stars === 1 ? `${artist ? `${artist.name} won't` : "Won't"} be suggested again` : `${artist ? `${artist.name}: suggested` : 'Suggested'} ${steerState(stars) ?? 'as usual again'}`)
  sendMarks()
}
/** What was ruled out, to be able to take it back. */
export const never = computed(() => ({ artists: library.value.artists.filter((a) => artistRating(a.id) === 1), songs: library.value.songs.filter((s) => rating(s.id) === 1) }))

export const history = signal<K.History>(K.noHistory)
interface Listening { key: number; song: Song; began: number; heard: number; last: number; clock: number; counted: boolean }
let listening: Listening | null = null
/** Adds up what was really heard. Seeking doesn't count. */
function listen(time: number) {
  const c = ownQueue.peek().current, now = performance.now()
  if (listening && listening.key !== c?.key) stopListening(true)
  const s = c && library.peek().song(c.song)
  if (!s) return
  const l = listening ??= { key: c.key, song: s, began: 0, heard: 0, last: time, clock: now, counted: false }
  if (own.playing.peek() && time > l.last) { l.began ||= Date.now(); l.heard += Math.min(time - l.last, (now - l.clock) / 1000 + 0.3) }
  l.last = time; l.clock = now
  if (l.counted || l.heard < K.enough(s.seconds) || !l.heard) return
  l.counted = true; failures = 0
  history.value = K.addPlay(history.peek(), { song: s.id, album: s.albumId, at: l.began, whole: false })
  // Read again each time, because another tab may have sent some of them.
  remember('plays', [...recall<K.Waiting[]>('plays', []), { song: s.id, at: l.began }])
  sendMarks()
}
function stopListening(left = false) {
  const l = listening
  listening = null
  if (!l) return
  if (l.counted) { if (l.heard > l.song.seconds * 0.9) history.value = K.wasWhole(history.peek(), l.began) }
  // Left within half a minute while the music went on: that says something. Stopping doesn't.
  else if (left && l.heard > 0 && l.heard < 30 && own.playing.peek()) history.value = K.addSkip(history.peek(), { song: l.song.id, album: l.song.albumId, at: l.began, whole: false })
}

let sendingMarks = 0, isSendingMarks = false, marksAgain = false
/** A moment later, so that a heart given by mistake and taken back never leaves the page. */
function sendMarks() { clearTimeout(sendingMarks); sendingMarks = window.setTimeout(() => { if (!isOffline.value) void syncMarks() }, 500) }
/** Fetches the server's hearts, then sends hearts, ratings and plays. One run at a time, and one tab. */
async function syncMarks() {
  if (state.value === 'signedOut' || user.value === null) return
  if (isSendingMarks) { marksAgain = true; return }
  isSendingMarks = true
  const run = async () => {
    do {
      marksAgain = false
      // Each on its own: a server that refuses one of them may still take the others.
      for (const part of [syncHearts, readRatings, sendRatings, sendPlays]) try { await part() } catch (e) { problem(e); if (isOffline.value) return }
    } while (marksAgain)
  }
  try { await (navigator.locks ? navigator.locks.request('needle.marks', run) : run()) } finally { isSendingMarks = false }
}
const isGone = (e: unknown) => e instanceof api.ApiError && e.kind === 'gone'
async function syncHearts() {
  const now = K.settleHearts(hearts.value, await api.starred())
  if (!K.sameHearts(now, hearts.value)) hearts.value = now
  const wanted = hearts.value
  const send = async (on: boolean, ids: string[]): Promise<void> => {
    try { await api.star(on, ids); hearts.value = K.sentHearts(hearts.value, on, ids, wanted) } catch (e) {
      if (!isGone(e)) throw e
      // One song that's gone mustn't hold up the others.
      if (ids.length === 1) hearts.value = K.dropHeart(hearts.value, ids[0]!); else for (const id of ids) await send(on, [id])
    }
  }
  // The oldest first, so that the server has them in the same order.
  for (const [on, all] of [[true, Object.keys(wanted.given).sort((a, b) => wanted.given[a]! - wanted.given[b]!)], [false, wanted.taken]] as const)
    for (let i = 0; i < all.length; i += 50) await send(on, all.slice(i, i + 50))
}
/** Every few minutes is enough, the list of artists can be long. */
let ratingsAt = 0
async function readRatings() {
  if (Date.now() - ratingsAt < 120e3) return
  const sent = ratings.value.sent, artists = await api.artistRatings()
  ratingsAt = Date.now()
  const isArtist = (id: string) => !library.value.song(id)
  // What was sent before this was read is in there. Another device may have changed it since.
  ratings.value = { ...ratings.value, artists, sent: Object.fromEntries(Object.entries(ratings.value.sent).filter(([id, n]) => !(isArtist(id) && sent[id] === n))) }
}
async function sendRatings() {
  for (const [id, stars] of Object.entries(ratings.value.waiting)) {
    let gone = false
    try { await api.rate(id, stars) } catch (e) { if (!isGone(e)) throw e; gone = true }
    const { waiting, sent, ...rest } = ratings.value, left = { ...waiting }
    // Rated again in the meantime: that one is still to be sent.
    if (left[id] === stars) delete left[id]
    ratings.value = { ...rest, waiting: left, sent: gone ? sent : { ...sent, [id]: stars } }
  }
}
async function sendPlays() {
  for (;;) {
    const p = recall<K.Waiting[]>('plays', [])[0]
    if (!p) return
    try {
      // The answer got lost the last time. The server says when it counted the song last.
      if (!p.sent || (await api.lastPlayed(p.song)) < p.at - 1000) {
        remember('plays', recall<K.Waiting[]>('plays', []).map((x, i) => (i ? x : { ...x, sent: true })))
        await api.scrobble(p.song, p.at)
      }
    } catch (e) { if (!isGone(e)) throw e }
    remember('plays', recall<K.Waiting[]>('plays', []).filter((x) => x.song !== p.song || x.at !== p.at))
  }
}

// MARK: what to propose

export const picks = signal<Picks>({ songs: [], albums: [] })
/** The server was asked once, so the picks don't change under somebody's eyes a moment later. */
const hasLooked = signal(false)
let pickedFor = ''
/** Every song and artist with stars. */
export const steering = computed(() => [...library.value.songs.map((s) => [s.id, rating(s.id)]), ...library.value.artists.map((a) => [a.id, artistRating(a.id)])].filter((x) => x[1]).join(' '))
/** Costs nothing if nothing changed since the last time. While little is known yet, each bit more counts as well. */
export function pick() {
  const lib = library.value, h = history.value, loved = K.lovedIds(hearts.value), l = lists.value
  if (!hasLooked.value || !lib.songs.length) return
  const made = [new Date().toDateString(), user.value, lib.songs.length, newest(lib.albums)[0]?.created, Math.min(5, Math.floor(h.plays.length / 10)), Math.min(3, loved.length), Math.min(5, Math.floor(l.reduce((n, x) => n + x.songs.length, 0) / 20)), steering.value].join()
  if (made === pickedFor) return
  pickedFor = made
  const taste = (now: number) => new Taste({ library: lib, history: h, playlists: l.map((x) => x.songs), loved: new Set(loved), now, rating: (s) => rating(s.id), artist: artistRating, read: readAt, sounds: sounds.like })
  // As things stood when the day began, so that steering one song doesn't turn the others over. On the first day that's nothing yet.
  const best = () => { const morning = taste(new Date().setHours(0, 0, 0, 0)); return morning.isInformed ? morning : taste(Date.now()) }
  const first = best(), show = (p: Picks) => { picks.value = p; void write('picks', { made, picks: p }) }
  const day = new Date().toDateString(), missing = first.seeds.filter((id) => sounds.day !== day || !sounds.like[id])
  if (!missing.length) return show(first.picks())
  // The server may take a moment to answer. Until then there's what was picked before, or on the first visit a mix without it.
  if (!picks.value.songs.length) picks.value = first.picks()
  void askWhatSoundsAlike(missing, day).then(() => { if (pickedFor === made) show(best().picks()) })
}

/** What the server said sounds like the songs somebody likes most, and the day it was asked. */
let sounds: { day: string; like: Record<string, string[]> } = { day: '', like: {} }
async function askWhatSoundsAlike(missing: readonly string[], day: string) {
  const who = user.value, like = sounds.day === day ? { ...sounds.like } : {}
  try { for (const id of missing) like[id] = await api.soundsLike(id) } catch (e) {
    // The server is away: ask again another time.
    if (e instanceof api.ApiError && e.kind === 'offline') return
    // Without a plugin that analyses the music, the first question is the last one for today. Yesterday's answers do.
    for (const id of missing) like[id] ??= sounds.like[id] ?? []
  }
  if (user.value !== who) return
  sounds = { day, like }
  await write('sounds', sounds)
}

/** Playlists and albums that were put on, as long as they exist. */
export const recentSources = computed(() => lately.value.map((x) => x.source).filter((s) => (s.kind === 'playlist' ? !!list(s.id) : s.kind === 'album' && !!library.value.album(s.id))))

// MARK: playlists

export interface List {
  id: string; name: string; songs: string[]; readOnly: boolean
  /** A sentence about it, which the server keeps with it. */
  comment: string
  /** What the server had when it was last asked. Null for one that isn't there yet. */
  server: api.Version | null
  gone?: boolean
  /** Somebody else's, who shares it with this account. `by` and `fresh` are as the server sends them. */
  from?: { owner: api.Person; role: api.Role; by: string[]; fresh: number[] }
}
// What the browser kept from before 0.1.5 has none.
const withComment = (l: List): List => ({ ...l, comment: l.comment ?? '', server: l.server && { ...l.server, comment: l.server.comment ?? '' } })
const allLists = signal<List[]>([])
export const lists = computed(() => allLists.value.filter((l) => !l.gone))
/** Who shares what with whom, as the server said it last. */
export const shares = signal<api.Shares>(api.noShares)
/** Playlists of other people who share them with this account. They're changed through needle's server, and never here alone. */
export const theirs = computed<List[]>(() => shares.value.theirs.map((t) => ({ id: t.playlist, name: t.name, comment: t.comment, songs: t.songs, readOnly: true, server: { id: t.playlist, name: t.name, comment: t.comment, songs: t.songs, changed: t.changed }, from: { owner: t.owner, role: t.role, by: t.by, fresh: t.fresh } })))
export const list = (id: string) => lists.value.find((l) => l.id === id) ?? theirs.value.find((l) => l.id === id)
export const canAdd = (l: List) => !l.readOnly || l.from?.role === 'add'
export const songsOf = (l: { songs: readonly string[] }) => l.songs.flatMap((id) => library.value.song(id) ?? [])
const waits = (l: List) => !l.readOnly && (l.gone || !l.server || l.server.name !== l.name || l.server.comment !== l.comment || !same(l.server.songs, l.songs))
export const isWaiting = waits
export const waiting = computed(() => allLists.value.filter(waits).length)

const edit = (id: string, f: (l: List) => List) => { allLists.value = allLists.value.map((l) => (l.id === id ? f(l) : l)) }

function changeList(name: string | null, id: string, f: (l: List) => List) {
  const old = list(id)
  if (!old || old.readOnly) return
  edit(id, f)
  const now = list(id) ?? old
  if (name && (now.name !== old.name || now.comment !== old.comment || !same(now.songs, old.songs))) step(name, () => {
    // The id changes once when the server gives a new playlist its own.
    changeList(null, renamed.get(id) ?? id, (l) => ({ ...l, name: l.name === now.name ? old.name : l.name, comment: l.comment === now.comment ? old.comment : l.comment, songs: merge(now.songs, old.songs, l.songs) }))
  })
  send()
}
const renamed = new Map<string, string>()

export function makeList(name: string, songs: readonly string[] = [], comment = ''): string {
  const id = `new-${Date.now().toString(36)}`
  allLists.value = [{ id, name, songs: [...songs], comment, readOnly: false, server: null }, ...allLists.value]
  send()
  return id
}
/** Adds at the end, or in front of the song at `place`. Songs that are in already need to be meant. */
export function addToList(id: string, songs: readonly string[], place?: number, evenIfIn = false) {
  const l = list(id)
  if (!l || !songs.length || !canAdd(l)) return
  const add = evenIfIn ? songs : songs.filter((s) => !l.songs.includes(s))
  const here = at.value.page === 'playlist' && at.value.id === id, to = here ? '' : ` to ${l.name}`
  if (!add.length) {
    mark(songs)
    say(songs.length > 1 ? 'All of them are in already' : here ? `Already in, number ${l.songs.indexOf(songs[0]!) + 1}` : `Already in ${l.name}`, { again: [id, ...songs] })
    return
  }
  if (l.from) { void addToTheirs(l, add, to); return }
  const i = place ?? l.songs.length
  changeList('Adding', id, (x) => ({ ...x, songs: x.songs.toSpliced(i, 0, ...add) }))
  mark(add)
  say(add.length === 1 ? (here ? `Added as number ${i + 1}` : `Added${to}`) : `Added ${add.length} songs${to}${add.length < songs.length ? ', the others were in' : ''}`, { undo: true })
}
export function removeFromList(id: string, places: ReadonlySet<number>) {
  const l = list(id)
  if (l?.from) { void removeFromTheirs(l, places); return }
  changeList('Removing', id, (l) => ({ ...l, songs: l.songs.filter((_, i) => !places.has(i)) }))
  say(`Removed ${count(places.size, 'song')}`, { undo: true })
}
export function moveInList(id: string, places: ReadonlySet<number>, to: number) { changeList('Moving', id, (l) => ({ ...l, songs: moved(l.songs, places, to) })) }
export function renameList(id: string, name: string) { if (name.trim()) changeList('Renaming', id, (l) => ({ ...l, name: name.trim() })) }

export function setList(id: string, name: string, songs: readonly string[], comment: string) { changeList('Changing', id, (l) => ({ ...l, name, comment, songs: [...songs] })) }

const goneUntil = new Map<string, number>()
/** The server hears of it a little later, so that it can be taken back. */
export function deleteList(id: string) {
  const l = list(id)
  if (!l || l.readOnly) return
  edit(id, (x) => ({ ...x, gone: true }))
  if (at.value.page === 'playlist' && at.value.id === id) replace('home')
  step('Deleting', () => { edit(renamed.get(id) ?? id, (x) => ({ ...x, gone: false })); if (!allLists.value.some((x) => x.id === (renamed.get(id) ?? id))) allLists.value = [{ ...l, server: null }, ...allLists.value]; send() })
  say(`Deleted ${l.name}`, { undo: true })
  goneUntil.set(id, Date.now() + 9500)
  setTimeout(send, 10000)
}

// MARK: shared playlists

/** As Navidrome compares names: only A to Z are the same as a to z. */
const me = () => user.value?.replace(/[A-Z]/g, (c) => c.toLowerCase()) ?? ''
export const sharedWith = (id: string) => shares.value.mine.find((m) => m.playlist === id)?.with ?? []
/** Whether this account may share this playlist. One that isn't on the server yet can't be. */
export const canShare = (l: List) => shares.value.canShare && !l.from && !l.readOnly && !!l.server && !!l.songs
/** Who added each song, if somebody else can have. */
export function addedBy(l: List): (api.Person | undefined)[] | null {
  const s = shares.value, mine = s.mine.find((m) => m.playlist === l.id)
  if (!l.from && !mine) return null
  const self = { user: me(), name: 'You' }, people = new Map<string, api.Person>([...s.people, ...(mine?.with ?? []), ...(l.from ? [l.from.owner] : []), self].map((p) => [p.user, p]))
  if (l.from) return l.songs.map((_, i) => people.get(l.from!.by[i] || l.from!.owner.user))
  // If a song is in there twice, the later one came later. So it goes from the back.
  const left = [...mine!.by], out: (api.Person | undefined)[] = []
  for (let i = l.songs.length - 1; i >= 0; i--) { const k = left.findLastIndex((a) => a.song === l.songs[i]); out[i] = k < 0 ? self : people.get(left.splice(k, 1)[0]!.by) }
  return out
}
export const isMineIn = (l: List, place: number) => l.from?.by[place] === me()

let askedShares = 0
/** Says whether it worked, and tells people if it didn't. */
async function shareDo(wish: api.ShareWish, failed: string): Promise<boolean> {
  const n = ++askedShares
  try { const s = await api.shares(wish); if (n === askedShares) shares.value = s ?? without(shares.value, wish); return true } catch (e) {
    if (e instanceof api.ApiError && e.kind === 'signedOut') problem(e)
    else if (failed) say(e instanceof api.ApiError && e.kind === 'offline' ? `${failed} The server can't be reached right now.` : failed)
    void syncShares()
    return false
  }
}
/** What ended, while the server can't say how things are. */
function without(s: api.Shares, w: api.ShareWish): api.Shares {
  if (w.do === 'leave') return { ...s, theirs: s.theirs.filter((t) => t.playlist !== w.playlist) }
  if (w.do === 'stop') return { ...s, mine: s.mine.map((m) => (m.playlist === w.playlist ? { ...m, with: m.with.filter((p) => p.user !== w.with) } : m)).filter((m) => m.with.length) }
  return s
}
async function syncShares() {
  const n = askedShares
  try { const s = await api.shares(); if (n === askedShares && !alike(s, shares.value)) shares.value = s } catch (e) {
    // While the server or the plugin is away, what was there stays.
    if (e instanceof api.ApiError && e.kind === 'gone' && n === askedShares && shares.value !== api.noShares) shares.value = api.noShares
  }
}
const alike = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export const share = (id: string, person: string, role: api.Role) => shareDo({ do: 'share', playlist: id, with: person, role }, "It couldn't be shared.")
export const stopSharing = (id: string, p: api.Person) => shareDo({ do: 'stop', playlist: id, with: p.user }, `It's still shared with ${p.name}.`)
export async function leaveList(id: string): Promise<boolean> {
  if (!(await shareDo({ do: 'leave', playlist: id }, "It couldn't be removed."))) return false
  if (at.value.page === 'playlist' && at.value.id === id) replace('playlists')
  return true
}
/** Somebody looks at it, so nothing in it is new any longer. */
export const seen = (id: string) => shareDo({ do: 'seen', playlist: id }, '')

async function addToTheirs(l: List, songs: readonly string[], to: string) {
  if (!(await shareDo({ do: 'add', playlist: l.id, songs }, `Not added${to}.`))) return
  mark(songs)
  step('Adding', () => { void (async () => { for (const s of [...songs].reverse()) if (!(await shareDo({ do: 'remove', playlist: l.id, songs: [s], index: -1 }, `Not taken back${to}.`))) return })() })
  say(songs.length === 1 ? `Added${to || ` for ${l.from!.owner.name} too`}` : `Added ${songs.length} songs${to}`, { undo: true })
}
/** Only the songs this account added go. */
async function removeFromTheirs(l: List, places: ReadonlySet<number>) {
  const own = [...places].filter((i) => isMineIn(l, i)).sort((a, b) => b - a)
  if (!own.length) { say(`Only ${l.from!.owner.name} can take that out`); return }
  const gone: string[] = []
  let all = true
  for (const i of own) { all = await shareDo({ do: 'remove', playlist: l.id, songs: [l.songs[i]!], index: i }, 'Not removed.'); if (!all) break; gone.unshift(l.songs[i]!) }
  if (gone.length) step('Removing', () => { void shareDo({ do: 'add', playlist: l.id, songs: gone }, `Not put back into ${l.name}.`) })
  if (!all) return
  say(`Removed ${count(own.length, 'song')}${own.length < places.size ? `. The others are ${l.from!.owner.name}'s` : ''}`, { undo: true })
}

let sending = 0, isSending = false, sendsAgain = false
function send() { clearTimeout(sending); sending = window.setTimeout(() => void exchange(), 400) }

/** Sends what changed here and fetches what changed there. One run at a time. */
async function exchange() {
  if (state.value === 'signedOut' || user.value === null) return
  if (isSending) { sendsAgain = true; return }
  isSending = true
  try {
    do {
      sendsAgain = false
      const { mine: there, others } = await api.playlists(user.value)
      // Versions before 0.1.10 showed those. They only go from this browser.
      if (allLists.value.some((l) => l.server && others.has(l.server.id))) allLists.value = allLists.value.filter((l) => !l.server || !others.has(l.server.id))
      for (const l of allLists.value) {
        const s = l.server
        if (!s) { if (l.gone) allLists.value = allLists.value.filter((x) => x.id !== l.id); else await create(l); continue }
        const t = there.find((x) => x.id === s.id)
        if (!t) { lost(l); continue }
        if (t.readOnly !== l.readOnly) edit(l.id, (x) => ({ ...x, readOnly: t.readOnly }))
        // For a few seconds it can still be taken back.
        if (l.gone) { if (Date.now() >= (goneUntil.get(l.id) ?? 0)) await remove(l); continue }
        if (waits(l) || t.changed !== s.changed || t.name !== s.name || t.comment !== s.comment) await settle(l, s, t.readOnly)
      }
      for (const t of there) if (!allLists.value.some((l) => l.server?.id === t.id)) {
        const v = await api.playlist(t.id)
        allLists.value = [...allLists.value, { id: v.id, name: v.name, songs: v.songs, comment: v.comment, readOnly: t.readOnly, server: v }]
      }
      isOffline.value = false
    } while (sendsAgain)
  } catch (e) { problem(e) } finally { isSending = false }
}
async function remove(l: List) { await api.deletePlaylist(l.server!.id); allLists.value = allLists.value.filter((x) => x.id !== l.id) }
/** Deleted elsewhere. Changes nobody has seen yet bring it back as a new one. */
function lost(l: List) { if (waits(l) && !l.gone) { edit(l.id, (x) => ({ ...x, server: null })); sendsAgain = true } else allLists.value = allLists.value.filter((x) => x.id !== l.id) }

async function create(l: List) {
  const v = await api.createPlaylist(l.name, l.songs)
  batch(() => {
    renamed.set(l.id, v.id)
    edit(l.id, (x) => ({ ...x, id: v.id, server: v }))
    renamePage(l.id, v.id)
    const m = message.value; if (m?.open?.[1] === l.id) message.value = { ...m, open: [m.open[0], v.id] }
    for (const s of [ownQueue, farQueue]) { const q = s.value; if (q.source?.id === l.id) s.value = { ...q, source: { ...q.source, id: v.id } } }
    lately.value = lately.value.map((h) => (h.source.id === l.id ? { ...h, source: { ...h.source, id: v.id } } : h))
  })
  if (waits(allLists.value.find((x) => x.id === v.id) ?? l)) sendsAgain = true
}
async function settle(l: List, base: api.Version, readOnly: boolean) {
  const there = await api.playlist(base.id)
  const take = (since: { name: string; comment: string; songs: string[] }, v: api.Version) => edit(l.id, (x) => ({ ...x, name: x.name === since.name || readOnly ? v.name : x.name, comment: x.comment === since.comment || readOnly ? v.comment : x.comment, songs: readOnly ? v.songs : merge(since.songs, x.songs, v.songs), server: v }))
  take(base, there)
  const mine = allLists.value.find((x) => x.id === l.id)
  if (!mine || mine.gone || !waits(mine)) return
  // Songs at the end are the common case, and adding them touches nothing else.
  const isLonger = there.songs.every((s, i) => mine.songs[i] === s)
  if (mine.name !== there.name || mine.comment !== there.comment || isLonger || !mine.songs.length)
    await api.updatePlaylist(base.id, { ...(mine.name === there.name ? {} : { name: mine.name }), ...(mine.comment === there.comment ? {} : { comment: mine.comment }), add: isLonger ? mine.songs.slice(there.songs.length) : [], remove: mine.songs.length ? [] : there.songs.map((_, i) => i) })
  if (!isLonger && mine.songs.length) await api.replacePlaylist(base.id, mine.songs)
  take(mine, await api.playlist(base.id))
}

// MARK: starting

/** `form` goes up when songs carry something new, so that a library from before is read again. */
interface Kept { user: string; scan: string; form?: number; at?: number; songs: Song[]; albums: api.PlainAlbum[] }
const form = 2
/** What the server's last scan was when the library was read, and when that was. */
let scanned: string | undefined, readAt = 0

export const quality = signal<Quality>(recall('quality', 'original'))
export async function start() {
  own.quality = quality.value
  own.setVolume(recall('volume', 1))
  ownRepeat.value = recall('repeat', 'off')
  let who: string | null = null
  try { who = await api.whoAmI() } catch (e) { problem(e); who = recall<string | null>('user', null) }
  if (!who) { state.value = 'signedOut'; return }
  await enter(who)
}
export async function enter(name: string) {
  // What's still on its way belongs to somebody else.
  if (recall('user', name) !== name) { forgetAll(); askedShares++; shares.value = api.noShares; allLists.value = []; await wipe() }
  user.value = name; remember('user', name)
  const kept = await read<Kept>('library')
  if (kept?.user === name) {
    allLists.value = ((await read<List[]>('playlists')) ?? []).map(withComment)
    shares.value = (await read<api.Shares>('shares')) ?? api.noShares
    const [h, r, d, p, s] = await Promise.all([read<K.Hearts>('hearts'), read<Ratings>('ratings'), read<K.History>('history'), read<{ made: string; picks: Picks }>('picks'), read<typeof sounds>('sounds')])
    if (h) hearts.value = h
    if (r) ratings.value = r
    if (d) history.value = d
    if (s) sounds = s
    if (p) { pickedFor = p.made; picks.value = p.picks }
    readAt = kept.at ?? 0
    library.value = new Library(kept.songs, kept.albums)
    if (kept.form === form) scanned = kept.scan
    restore(); state.value = 'ready'
  } else state.value = 'reading'
  keep()
  await refresh()
}
let isRefreshing = false
const isSignedOut = () => state.value === 'signedOut'
export async function refresh() {
  if (isRefreshing || user.value === null || state.value === 'signedOut') return
  isRefreshing = true
  try {
    const now = await api.lastScan()
    // Ratings from other devices come with the songs, and no scan tells of them.
    if (now !== scanned || state.value !== 'ready' || Date.now() - readAt > 3600e3) {
      const at = Date.now(), sent = ratings.value.sent, all = await api.library((n) => { progress.value = n })
      batch(() => { library.value = new Library(all.songs, all.albums); if (state.value !== 'ready') restore() })
      scanned = now; readAt = at
      ratings.value = { ...ratings.value, sent: Object.fromEntries(Object.entries(ratings.value.sent).filter(([id, n]) => !(library.value.song(id) && sent[id] === n))) }
      void write('library', { user: user.value, scan: now, form, at, ...all } satisfies Kept)
    }
    isOffline.value = false
    void syncShares()
    await Promise.all([exchange(), syncMarks()])
    if (!isSignedOut()) state.value = 'ready'
  } catch (e) { problem(e) } finally { isRefreshing = false; hasLooked.value = true }
}
function restore() {
  const s = recall<Q.SavedQueue | null>('queue', null)
  if (s) { ownQueue.value = Q.load(s, (id) => !!library.value.song(id)); beginHere(false, recall('time', 0)) }
  lately.value = recall('lately', []); songsLately.value = recall('songsLately', [])
}

let keeps = false
function keep() {
  if (keeps) return
  keeps = true
  linkUp()
  effect(() => remember('queue', Q.save(ownQueue.value)))
  effect(() => remember('lately', lately.value))
  effect(() => remember('songsLately', songsLately.value))
  effect(() => remember('repeat', ownRepeat.value))
  effect(() => remember('volume', own.volume.value))
  effect(() => { const l = allLists.value; void write('playlists', l) })
  effect(() => { const s = shares.value; void write('shares', s) })
  effect(() => { const h = hearts.value; void write('hearts', h) })
  effect(() => { const r = ratings.value; void write('ratings', r) })
  effect(() => { const h = history.value; void write('history', h) })
  effect(() => { void ownQueue.value; const t = own.time.value; untracked(() => listen(t)) })
  effect(() => { own.quality = quality.value; remember('quality', quality.value) })
  effect(() => { const q = ownQueue.value, c = ownRepeat.value === 'one' ? q.current : Q.next(q), n = c ? library.value.song(c.song) : (ownRepeat.value === 'all' ? library.value.song(Q.startOver(ownQueue.value).current?.song ?? '') : undefined); own.expect(n ?? null) })
  let second = -1, counted = -1
  effect(() => {
    const t = Math.floor(own.time.value), c = ownQueue.peek().current
    if (t === second) return
    second = t
    if (t % 5 === 0) remember('time', t)
    if (c && t >= 30 && counted !== c.key) { counted = c.key; failures = 0; songsLately.value = [c.song, ...songsLately.peek().filter((s) => s !== c.song)].slice(0, 100) }
  })
  setInterval(() => { if (isOffline.value) void refresh() }, 15000)
  // Somebody may be changing a playlist on their phone right now.
  setInterval(() => { if (!document.hidden && !isOffline.value) void refresh() }, 30000)
  addEventListener('online', () => void refresh())
  let hiddenAt = 0
  document.addEventListener('visibilitychange', () => { if (document.hidden) { hiddenAt = Date.now(); if (waiting.value) void exchange() } else if (Date.now() - hiddenAt > 5000) void refresh() })
}
export async function leave() {
  own.clear()
  await syncMarks()
  try { await api.signOut() } catch { /* the cookie stays until the server is back */ }
  forgetAll(); await wipe()
  location.reload()
}

// MARK: small things the pages share

export const albumSource = (a: Album): Q.Source => ({ kind: 'album', id: a.id, title: a.name })
export const listSource = (l: List): Q.Source => ({ kind: 'playlist', id: l.id, title: l.name })
export function openSource(s: Q.Source) { if (s.id.startsWith('together\n')) open('together', s.id.split('\n').slice(1).join(',')); else if (s.kind === 'songs') open(s.id === 'favorites' ? 'favorites' : s.id === 'picks' ? 'home' : s.id.startsWith('draft-') ? 'describe' : 'songs', s.id.startsWith('draft-') ? s.id.slice(6) : ''); else open(s.kind, s.id) }
