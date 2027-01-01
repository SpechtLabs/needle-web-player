import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { coverAddress } from '../api.ts'
import { isLoved, library, love, player, song, songsOf, toggle, skip, previous, repeat, queue, setShuffled } from '../model.ts'
import { clock, spoken } from '../say.ts'
import { Icon, type IconName } from './icons.tsx'

/** Pictures that aren't square, with how many times longer the long side is. The server measures the long side, so those are asked for larger. */
const long = new Map<string, number>()

/** A record's sleeve: square, nothing printed on it. One that isn't square shows its middle. Without a picture it shows its title, like a plain sleeve somebody wrote on. */
export function Cover({ id, name = '', size = 160, eager }: { id: string; name?: string; size?: 160 | 480 | 1200; eager?: boolean }) {
  const [broken, setBroken] = useState(''), [, again] = useState(0)
  if (!id || broken === id) return <span class={size > 160 && name ? 'cover plain' : 'cover plain ring'} aria-hidden="true">{size > 160 && name && <b>{name}</b>}</span>
  const measure = (i: HTMLImageElement) => {
    const [a, b] = [i.naturalWidth, i.naturalHeight], r = Math.min(4, Math.max(a, b) / Math.min(a, b))
    if (r > 1.02 && !long.has(id)) { long.set(id, r); again(r) }
  }
  return <span class="cover"><img src={coverAddress(id, Math.ceil(size * (long.get(id) ?? 1)))} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" draggable={false} onLoad={(e) => measure(e.currentTarget)} onError={() => setBroken(id)} /></span>
}

/** Four sleeves from a playlist, or one. */
export function Mosaic({ songs, name = '', size = 480 }: { songs: readonly string[]; name?: string; size?: 160 | 480 }) {
  const covers = coversOf(songs, 4)
  if (covers.length < 4) return <Cover id={covers[0] ?? ''} name={name} size={size} />
  return <span class="cover mosaic">{covers.map((c) => <Cover key={c} id={c} size={size} />)}</span>
}
export function coversOf(songs: readonly string[], n: number): string[] {
  const out: string[] = []
  for (const s of songsOf({ songs })) { const c = library.value.coverOf(s); if (c && !out.includes(c)) { out.push(c); if (out.length === n) break } }
  return out
}

export function IconButton({ icon, label, onClick, on, class: c = '', disabled, title }: { icon: IconName; label: string; onClick: (e: MouseEvent) => void; on?: boolean; class?: string; disabled?: boolean; title?: string }) {
  return <button type="button" class={`icon-button ${c}`} aria-label={label} title={title ?? label} aria-pressed={on} disabled={disabled} onClick={onClick}><Icon name={icon} /></button>
}
/** Loved or not. A heart is a star on the server. */
export function Heart({ id }: { id: string }) {
  const on = isLoved(id)
  return <button type="button" class={on ? 'icon-button heart loved' : 'icon-button heart'} aria-pressed={on} aria-label="Favorite" title={on ? 'Remove from Favorites (L)' : 'Add to Favorites (L)'} onClick={() => love([id], !on, true)}><Icon name={on ? 'loved' : 'heart'} /></button>
}
export function Button({ icon, children, onClick, main, disabled }: { icon?: IconName; children: ComponentChildren; onClick: () => void; main?: boolean; disabled?: boolean }) {
  return <button type="button" class={main ? 'button main' : 'button'} disabled={disabled} onClick={onClick}>{icon && <Icon name={icon} />}{children}</button>
}

/** What can be done with all of a page. */
export const PlayButtons = ({ play, mix, empty, plays }: { play: () => void; mix: () => void; empty: boolean; plays: boolean }) => (
  <div class="buttons"><Button icon={plays ? 'pause' : 'play'} main onClick={play} disabled={empty}>{plays ? 'Pause' : 'Play'}</Button><Button icon="shuffle" onClick={mix} disabled={empty}>Shuffle</Button></div>
)

export function Transport({ big }: { big?: boolean }) {
  const plays = player.playing.value, none = !song.value
  return <div class={big ? 'transport big' : 'transport'} role="group" aria-label="Playback">
    <IconButton icon="previous" label="Previous song" onClick={previous} disabled={none} />
    <button type="button" class="icon-button play" aria-label={plays ? 'Pause' : 'Play'} title={plays ? 'Pause (space)' : 'Play (space)'} disabled={none} onClick={toggle}><Icon name={plays ? 'pause' : 'play'} /></button>
    <IconButton icon="next" label="Next song" onClick={skip} disabled={none} />
  </div>
}
export function Modes() {
  const r = repeat.value, on = queue.value.shuffled
  return <>
    <IconButton icon="shuffle" label="Shuffle what's left" class="switch" on={on} onClick={() => setShuffled(!on)} />
    <IconButton icon={r === 'one' ? 'one' : 'repeat'} label={r === 'off' ? 'Repeat: off' : r === 'all' ? 'Repeat: all' : 'Repeat: this song'} class="switch" on={r !== 'off'} onClick={() => { repeat.value = r === 'off' ? 'all' : r === 'all' ? 'one' : 'off' }} />
  </>
}

export function SeekBar() {
  const s = song.value, [held, hold] = useState<number | null>(null)
  const all = s?.seconds ?? 0, now = Math.min(held ?? player.time.value, all)
  return <div class="seek">
    <input type="range" min={0} max={all || 1} step={1} value={now} disabled={!s} aria-label="Position in the song" aria-valuetext={`${spoken(now)} of ${spoken(all)}`}
      style={{ '--p': `${all ? (now / all) * 100 : 0}%` }}
      onInput={(e) => hold(Number(e.currentTarget.value))} onChange={(e) => { player.seek(Number(e.currentTarget.value)); hold(null) }} />
    <span class="times" aria-hidden="true"><span>{clock(now)}</span><span>{player.waiting.value && player.playing.value ? 'Loading' : `-${clock(all - now)}`}</span></span>
  </div>
}
export function Volume() {
  const v = player.volume.value
  // An Apple TV, for one, leaves that to the television.
  if (v === null) return <span class="volume none" />
  return <label class="volume"><Icon name="volume" /><input type="range" min={0} max={100} value={Math.round(v * 100)} aria-label="Volume" style={{ '--p': `${v * 100}%` }} onInput={(e) => player.setVolume(Number(e.currentTarget.value) / 100)} /></label>
}
