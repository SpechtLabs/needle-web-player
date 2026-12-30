// Two audio elements that take turns. While one plays, the other one has the next song ready.
import { signal } from '@preact/signals'
import type { Song } from './library.ts'
import { address, choose, type Quality, type Stream } from './sound.ts'

const silence = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA='

interface Deck { el: HTMLAudioElement; song: Song | null; stream: Stream | null; /** Where a converted stream begins within the song. */ from: number }

export class Player {
  readonly playing = signal(false)
  readonly waiting = signal(false)
  readonly time = signal(0)
  readonly stream = signal<Stream | null>(null)
  readonly volume = signal(1)
  quality: Quality = 'original'
  /** The next song began by itself. */
  onAdvance = () => {}
  /** The last one is over. */
  onEnd = () => {}
  onFail = (_: Song) => {}

  private decks: [Deck, Deck]
  private at = 0
  private upNext: Song | null = null
  private handover = 0
  /** A song needs a moment from being told to play until it sounds. How long is learned from every join. */
  private lead = 0.035
  private told = 0
  private can: (type: string) => boolean

  constructor() {
    const make = (): Deck => { const el = new Audio(); el.preload = 'auto'; return { el, song: null, stream: null, from: 0 } }
    this.decks = [make(), make()]
    this.can = (t) => this.decks[0].el.canPlayType(t) !== ''
    this.decks.forEach((d, i) => {
      const mine = (f: () => void) => () => { if (this.at === i) f() }
      d.el.addEventListener('timeupdate', mine(() => this.tick()))
      d.el.addEventListener('waiting', mine(() => { this.waiting.value = true }))
      for (const e of ['playing', 'canplay']) d.el.addEventListener(e, mine(() => { this.waiting.value = false }))
      d.el.addEventListener('ended', mine(() => { if (d.el.src !== silence) this.over() }))
      // The system can pause too, for a call or a pulled plug.
      d.el.addEventListener('pause', mine(() => { if (d.el.paused && !d.el.ended && !d.el.seeking && d.el.readyState > 2) this.playing.value = false }))
      d.el.addEventListener('error', () => this.failed(d, i))
    })
    // Phones let an element play by itself only after it was started by a touch once.
    const unlock = () => { const d = this.decks[1 - this.at]!; if (!d.song) { d.el.src = silence; void d.el.play().catch(() => {}) } }
    addEventListener('pointerup', unlock, { once: true, capture: true })
    addEventListener('keydown', unlock, { once: true, capture: true })
  }

  private get deck() { return this.decks[this.at]! }
  get song() { return this.deck.song }
  /** What's playing for a test to listen to. */
  get elements() { return this.decks.map((d) => d.el) }

  load(song: Song, play: boolean, from = 0) {
    this.cancelHandover()
    const other = this.decks[1 - this.at]!
    if (other.song === song && other.stream && from === 0 && other.el.readyState > 0) { this.stop(this.deck); this.at = 1 - this.at } else { this.stop(other); this.fill(this.deck, song, from) }
    this.upNext = null
    this.stream.value = this.deck.stream
    this.time.value = from
    if (play) this.play(); else { this.deck.el.pause(); this.playing.value = false }
  }

  private fill(d: Deck, song: Song, from: number, refused = false) {
    d.song = song; d.stream = choose(song, this.quality, this.can, refused)
    d.from = d.stream.format === 'raw' ? 0 : Math.floor(from)
    d.el.src = address(d.stream, from)
    d.el.volume = this.volume.value
    if (d.stream.format === 'raw' && from > 0) d.el.currentTime = from
  }
  private stop(d: Deck) { d.song = null; d.stream = null; d.el.pause(); if (d.el.hasAttribute('src')) { d.el.removeAttribute('src'); d.el.load() } }

  play() {
    if (!this.song) return
    this.playing.value = true
    this.deck.el.play().catch((e: DOMException) => { if (e.name === 'NotAllowedError') this.playing.value = false })
  }
  pause() { this.cancelHandover(); this.playing.value = false; this.deck.el.pause() }
  clear() { this.cancelHandover(); this.decks.forEach((d) => this.stop(d)); this.upNext = null; this.playing.value = false; this.waiting.value = false; this.time.value = 0; this.stream.value = null }

  seek(to: number) {
    const d = this.deck
    if (!d.song || !d.stream) return
    this.cancelHandover()
    to = Math.min(Math.max(0, to), Math.max(0, d.song.seconds - 1))
    this.time.value = to
    // A converted song can't be searched through, so it's asked for again from there.
    if (d.stream.format === 'raw') d.el.currentTime = to
    else { this.fill(d, d.song, to, d.stream.why === 'failed'); if (this.playing.value) this.play() }
  }

  setVolume(v: number) { this.volume.value = v; for (const d of this.decks) d.el.volume = v }

  /** Tells what comes next. It's fetched once this song is all here, or near its end. */
  expect(song: Song | null) {
    if (song === this.upNext) return
    this.cancelHandover()
    this.upNext = song
    const other = this.decks[1 - this.at]!
    if (other.song && other.song !== song) this.stop(other)
  }

  private get left() { const { el, song, stream } = this.deck; return (stream?.format === 'raw' && Number.isFinite(el.duration) ? el.duration : (song?.seconds ?? 0) - this.deck.from) - el.currentTime }

  private tick() {
    const d = this.deck, other = this.decks[1 - this.at]!
    if (!d.song) return
    this.time.value = d.from + d.el.currentTime
    if (this.told && d.el.currentTime > 0) {
      const took = (performance.now() - this.told) / 1000 - d.el.currentTime
      this.told = 0
      if (took >= 0 && took < 0.15) this.lead = (this.lead + took) / 2
    }
    const b = d.el.buffered, isHere = b.length > 0 && b.end(b.length - 1) >= d.el.duration - 0.3
    if (this.upNext && other.song !== this.upNext && (isHere || this.left < 30)) this.fill(other, this.upNext, 0)
    // Close to the end the next song is told when to begin, instead of waiting until this one says it's over.
    if (this.playing.value && !this.handover && d.stream?.format === 'raw' && this.left < 0.7 && other.song && other.song === this.upNext && other.el.readyState >= 3)
      this.handover = window.setTimeout(() => this.takeOver(), Math.max(0, (this.left - this.lead) * 1000))
  }
  private cancelHandover() { clearTimeout(this.handover); this.handover = 0 }

  private takeOver() {
    this.cancelHandover()
    this.at = 1 - this.at
    this.upNext = null
    this.stream.value = this.deck.stream; this.time.value = 0
    this.told = performance.now()
    this.play()
    this.onAdvance()
  }
  private over() {
    const other = this.decks[1 - this.at]!
    if (this.upNext && other.song === this.upNext && !other.el.error) this.takeOver(); else this.onEnd()
  }

  private failed(d: Deck, i: number) {
    if (!d.song || !d.stream || !d.el.hasAttribute('src')) return
    if (d.stream.format === 'raw') {
      this.fill(d, d.song, i === this.at ? this.time.value : 0, true)
      if (i === this.at) { this.stream.value = d.stream; if (this.playing.value) this.play() }
    } else if (i === this.at) { this.waiting.value = false; this.onFail(d.song) }
    else { this.stop(d) }
  }
}
