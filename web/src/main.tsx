import { effect } from '@preact/signals'
import { render } from 'preact'
import { canCompose, coverAddress } from './api.ts'
import { middle } from './ground.ts'
import * as M from './model.ts'
import { at, closePlayer, open, openPlayer, showsPlayer } from './route.ts'
import { openDescribe, saveDraft } from './ui/describe.tsx'
import { mod, watchTextSize } from './ui/look.ts'
import { App } from './ui/shell.tsx'
import { focusLine, isSettled, lineOf } from './ui/typing.ts'

watchTextSize()
render(<App />, document.getElementById('app')!)
void M.start()

// MARK: keys that work everywhere

addEventListener('keydown', (e) => {
  if (e.defaultPrevented || M.state.value !== 'ready') return
  const t = e.target as HTMLElement, writes = t.matches('input:not([type=range],[type=radio]),textarea,select'), k = e.key.toLowerCase()
  if (mod(e) && k === 'z' && !e.shiftKey && (!writes || (t.closest('.line') && (isSettled || (t.matches('.prose textarea') && !(t as HTMLTextAreaElement).value))))) M.undo()
  else if (mod(e) && k === 'k') { if (showsPlayer.value) closePlayer(); open('search'); focusLine() }
  else if (mod(e) && k === 's' && at.value.page === 'describe' && !showsPlayer.value) saveDraft()
  else if (writes || mod(e) || e.ctrlKey || e.metaKey || e.altKey) return
  else if (e.key === 'Escape' && showsPlayer.value) closePlayer()
  else if (e.key === ' ' && !t.closest('button,a,input,summary')) M.toggle()
  else if (e.key === '/') { if (showsPlayer.value) closePlayer(); if (!(lineOf.value || at.value.page === 'describe') || !focusLine()) open('search') }
  else if (k === 'l' && M.song.value) { const { id } = M.song.value; M.love([id], !M.isLoved(id)) }
  else if (k === 'd' && canCompose.value) { if (showsPlayer.value) closePlayer(); openDescribe() }
  else if (k === 'p') { if (showsPlayer.value) closePlayer(); else openPlayer() }
  else if (e.shiftKey && e.key === 'ArrowRight' && !t.matches('input')) M.skip()
  else if (e.shiftKey && e.key === 'ArrowLeft' && !t.matches('input')) M.previous()
  else return
  e.preventDefault()
})

// MARK: the page's height, without the keyboard of a phone

const view = window.visualViewport
if (view) {
  const fit = () => document.documentElement.style.setProperty('--high', `${view.height}px`)
  view.addEventListener('resize', fit); fit()
  // A phone pushes the page up for its keyboard, though the page has made room already.
  view.addEventListener('scroll', () => { if (view.offsetTop > 0) scrollTo(0, 0) })
}

// MARK: the system's own controls

const session = navigator.mediaSession
if (session) {
  const on = (a: MediaSessionAction, f: MediaSessionActionHandler) => { try { session.setActionHandler(a, f) } catch { /* not every browser has every one */ } }
  on('play', () => M.player.play()); on('pause', () => M.player.pause()); on('nexttrack', () => M.skip()); on('previoustrack', () => M.previous())
  on('seekto', (d) => { if (d.seekTime !== undefined) M.player.seek(d.seekTime) })
  on('seekforward', (d) => M.player.seek(M.player.time.value + (d.seekOffset ?? 10))); on('seekbackward', (d) => M.player.seek(M.player.time.value - (d.seekOffset ?? 10)))
  effect(() => {
    const s = M.song.value, c = M.library.value.coverOf(s)
    const show = (artwork: MediaImage[]) => { session.metadata = s ? new MediaMetadata({ title: s.title, artist: s.artist, album: s.album, artwork }) : null }
    show(c ? [160, 480, 1200].map((n) => ({ src: new URL(coverAddress(c, n), location.href).href, sizes: `${n}x${n}` })) : [])
    // The lock screen would show a wide picture whole.
    if (c) void middle(c).then((src) => { if (src && M.song.peek() === s) show([{ src, sizes: '600x600', type: 'image/jpeg' }]) })
  })
  effect(() => { session.playbackState = !M.song.value ? 'none' : M.player.playing.value ? 'playing' : 'paused' })
  effect(() => { const s = M.song.value, t = M.player.time.value; if (s && s.seconds) try { session.setPositionState({ duration: s.seconds, position: Math.min(t, s.seconds) }) } catch { /* between two songs */ } })
}
effect(() => { const s = M.song.value; document.title = s && M.player.playing.value ? `${s.title}, ${s.artist}` : 'needle' })
// For scripts/check.ts, which listens to the elements themselves.
Object.assign(window, { needle: { player: M.player, queue: M.queue, song: M.song, devices: M.devices, far: M.far } })
