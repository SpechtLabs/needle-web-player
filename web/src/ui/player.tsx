import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import * as M from '../model.ts'
import { closePlayer, open, openPlayer } from '../route.ts'
import { count } from '../say.ts'
import { soundLine, soundSteps } from '../sound.ts'
import { isAway, pull, putAway } from './bar.ts'
import { DeviceButton, Elsewhere, iconOf } from './devices.tsx'
import { Icon } from './icons.tsx'
import { groundOf, isTouch, shape } from './look.ts'
import { listsItem, showMenu, songItems } from './menu.tsx'
import { QueueLists } from './pages.tsx'
import { Cover, Heart, IconButton, Modes, SeekBar, Transport, Volume } from './parts.tsx'

/** What the sound is, and on demand every step from the file to the browser. */
export function SoundLine() {
  const [isOpen, show] = useState(false), box = useRef<HTMLDivElement>(null), s = M.song.value, stream = M.player.stream.value
  useEffect(() => {
    if (!isOpen) return
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) show(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); show(false) } }
    addEventListener('pointerdown', away, true); addEventListener('keydown', key, true)
    return () => { removeEventListener('pointerdown', away, true); removeEventListener('keydown', key, true) }
  }, [isOpen])
  if (!s || !stream || stream.song !== s.id) return null
  return <div class="sound" ref={box}>
    <button type="button" class="sound-line" aria-expanded={isOpen} title="From the file to the speaker" onClick={() => show(!isOpen)}>{soundLine(s, stream)}</button>
    {isOpen && <dl class="sound-steps">{soundSteps(s, stream, M.player.volume.value ?? 1).map((x) => <div key={x.title}><dt>{x.title}</dt><dd>{x.text}{x.note && <small>{x.note}</small>}</dd></div>)}</dl>}
  </div>
}
const album = () => { const s = M.song.value; return s && M.library.value.album(s.albumId) }
const artistOf = () => { const s = M.song.value, l = M.library.value; return s && (l.artist(s.artistId) ? s.artistId : album()?.artistId) }

/** The song that plays and nothing else. The room takes the colour of the sleeve's edge, so the picture seems to go on past its border. */
export function PlayerPage() {
  const s = M.song.value, a = album(), g = groundOf(a?.cover ?? ''), box = useRef<HTMLDivElement>(null), n = M.nextSong.value, src = M.queue.value.source, waits = M.queue.value.added.length
  useEffect(() => { const f = document.activeElement as HTMLElement | null; box.current?.focus(); return () => { if (f?.isConnected) f.focus({ preventScroll: true }) } }, [])
  // With the pointer at rest only the music is left.
  useEffect(() => {
    let t = 0
    const el = box.current!, wake = () => { el.classList.remove('idle'); clearTimeout(t); t = window.setTimeout(() => { if (M.player.playing.peek() && !el.querySelector(':focus-visible')) el.classList.add('idle') }, 4000) }
    if (!isTouch.value) { wake(); addEventListener('pointermove', wake); addEventListener('keydown', wake) }
    return () => { clearTimeout(t); removeEventListener('pointermove', wake); removeEventListener('keydown', wake) }
  }, [])
  return <div class={`player ${g.class}`} style={g.style} ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Now playing">
    <header>
      <IconButton icon="down" label="Close" title="Close (esc)" onClick={closePlayer} />
      {src && s && <button type="button" class="from" onClick={() => M.openSource(src)}><span>{M.queue.value.current?.added ? 'From your queue, then back to' : 'Playing from'}</span><b>{src.title}</b></button>}
      {s && <IconButton icon="more" label={`More for ${s.title}`} onClick={(e) => showMenu(s.title, songItems([s], true), e)} />}
    </header>
    {s ? <div class="player-body">
      <div class="player-art"><Cover key={a?.cover} id={a?.cover ?? ''} name={a?.name} size={1200} eager /></div>
      <div class="player-side">
        <div class="player-title"><div class="player-names"><h1 class={s.title.length > 26 ? 'long' : ''}>{s.title}</h1><p class="by"><button type="button" onClick={() => { const id = artistOf(); if (id) open('artist', id) }}>{s.artist}</button></p>{a && a.name !== s.title && <p class="meta"><button type="button" onClick={() => open('album', a.id)}>{a.name}{a.year ? `, ${a.year}` : ''}</button></p>}</div><Heart key={s.id} id={s.id} /></div>
        <div class="player-foot">
          <SeekBar />
          <div class="player-does"><Modes /><Transport big /><Volume /></div>
          <button type="button" class="next-up" onClick={() => open('queue')}>{n ? <><Cover id={M.library.value.coverOf(n)} /><span class="names"><small>Next</small><span class="title"><span>{n.title}</span></span></span></> : <span class="names"><span class="title"><span>Nothing after this</span></span></span>}{waits > 0 && <small>{waits} queued</small>}<Icon name="queue" /></button>
          <div class="player-where"><SoundLine /><DeviceButton /></div>
        </div>
      </div>
    </div> : <div class="nothing"><h1>Nothing is on</h1><p>Pick a playlist, or look up a song.</p></div>}
  </div>
}

/** What plays, with the queue under it. For windows with room for a third column. */
export function Column({ alone, children }: { alone?: boolean; children?: ComponentChildren }) {
  const s = M.song.value, a = album(), g = groundOf(a?.cover ?? '')
  if (!s) return <><Elsewhere />{children ?? <div class="column-empty"><h2>Nothing is on</h2><p>Pick a playlist, or type / and a song.</p></div>}</>
  return <>
    <Elsewhere />
    <section class={`column-now ${g.class}${alone ? ' alone' : ''}`} style={g.style} aria-label="Now playing">
      <div class="column-song"><button type="button" class="column-art" aria-label="Open now playing" title="Now playing (P)" onClick={openPlayer}><Cover id={a?.cover ?? ''} name={a?.name} size={480} eager /></button>
        <div class="names"><span class="title big-title">{s.title}</span><button type="button" class="artist" onClick={() => { const id = artistOf(); if (id) open('artist', id) }}>{s.artist}</button></div></div>
      <SeekBar />
      <div class="column-does"><Modes /><Transport /><Volume /></div>
      <SoundLine />
      <div class="column-more"><button type="button" class="chip" aria-haspopup="menu" onClick={(e) => showMenu(s.title, listsItem([s.id]).items!, e)}>Add to playlist</button><span class="column-end"><DeviceButton /><Heart key={s.id} id={s.id} /></span></div>
    </section>
    {children ?? (!alone && <div class="scroll column-queue"><QueueLists small /></div>)}
  </>
}
/** The same as a bar, for windows with two columns. On a high one, such as an upright tablet, the next songs stand beside it. */
export function Dock() {
  const s = M.song.value, a = album(), g = groundOf(a?.cover ?? '')
  if (!s || isAway.value) return <Elsewhere />
  const q = M.queue.value, coming = [...q.added.slice(0, 4), ...q.rest.slice(0, 4)].slice(0, 4).flatMap((e) => { const x = M.library.value.song(e.song); return x ? [{ key: e.key, song: x }] : [] })
  return <div class="docked"><Elsewhere /><section class={`dock ${g.class}`} style={g.style} aria-label="Now playing" onContextMenu={barMenu(s.title)} onPointerDown={(e) => { if ((e.target as Element).closest('.dock-art, .names')) pull(e, e.currentTarget) }}>
    <button type="button" class="dock-art" aria-label="Open now playing" title="Now playing (P)" onClick={openPlayer}><Cover id={a?.cover ?? ''} name={a?.name} size={480} eager /></button>
    <div class="dock-main"><div class="dock-title"><div class="names"><span class="title big-title">{s.title}</span><span class="artist">{s.artist}</span></div><DeviceButton quiet /></div><SeekBar /><div class="dock-does"><Transport /><Heart key={s.id} id={s.id} /></div></div>
    <div class="dock-next"><a href="#/queue">Up next<span>{q.added.length ? count(q.added.length, 'song') + ' queued' : ''}</span><Icon name="right" /></a>{coming.map((e) => <button key={e.key} type="button" onClick={() => M.jump(e.key)}><Cover id={M.library.value.coverOf(e.song)} /><span class="names"><span class="title"><span>{e.song.title}</span></span><span class="artist">{e.song.artist}</span></span></button>)}</div>
    <IconButton icon="queue" label="Queue" class="dock-queue" onClick={() => open('queue')} />
  </section></div>
}
/** For a mouse and for a long press. While something plays, the browser's own menu comes. */
const barMenu = (title: string) => (e: MouseEvent) => { if (!M.player.playing.peek()) showMenu(title, [{ label: 'Put away', act: putAway }], e) }
/** On Home, what was put away: where it was, one tap from going on. */
export function PutAway() {
  const s = M.song.value, f = M.far.value
  if (!s || !isAway.value || shape.value === 'wide') return null
  return <section class="put-away" aria-label="Paused"><button type="button" class="mini-song" onClick={openPlayer}><Cover id={album()?.cover ?? ''} name={album()?.name} /><span class="names"><span class="title"><span>{s.title}</span></span><span class="artist">Paused · {f ? f.name : s.artist}</span></span><span class="hidden">Open now playing</span></button>
    <IconButton icon="play" label="Go on" onClick={M.toggle} /></section>
}
export function Mini() {
  const s = M.song.value, a = album(), g = groundOf(a?.cover ?? '')
  const f = M.far.value
  if (!s || isAway.value) return <Elsewhere />
  return <><Elsewhere /><section class={`mini ${g.class}`} style={{ ...g.style, '--p': `${s.seconds ? Math.min(100, (M.player.time.value / s.seconds) * 100) : 0}%` }} aria-label="Now playing" onContextMenu={barMenu(s.title)} onPointerDown={(e) => pull(e, e.currentTarget)}>
    <button type="button" class="mini-song" onClick={openPlayer}><Cover id={a?.cover ?? ''} name={a?.name} /><span class="names"><span class="title"><span>{s.title}</span></span><span class="artist">{f ? <><Icon name={iconOf(f.kind)} />{f.name}</> : s.artist}</span></span><span class="hidden">Open now playing</span></button>
    <IconButton icon={M.player.playing.value ? 'pause' : 'play'} label={M.player.playing.value ? 'Pause' : 'Play'} onClick={M.toggle} />
    <IconButton icon="next" label="Next song" onClick={M.skip} />
  </section></>
}
