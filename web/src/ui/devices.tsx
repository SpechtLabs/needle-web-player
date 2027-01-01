// Where the music plays, and moving it.
import * as M from '../model.ts'
import { where, type Kind } from '../live.ts'
import { Icon, type IconName } from './icons.tsx'
import { showMenu, type Item } from './menu.tsx'

const icons: Record<Kind, IconName> = { tv: 'tv', phone: 'phone', pad: 'pad', mac: 'computer', web: 'computer' }
export const iconOf = (k: Kind): IconName => icons[k] ?? 'computer'

const showDevices = (e: MouseEvent) => {
  const f = M.far.value, here: Item = { label: 'This browser', icon: 'computer', on: !f, act: () => M.controlHere() }
  const there = M.devices.value.map((d): Item => ({ label: d.name, icon: iconOf(d.kind), on: f?.id === d.id, note: d.now ? `${d.now.playing ? 'Plays' : 'Paused:'} ${d.now.title}` : undefined, act: () => M.control(d) }))
  showMenu('Play on', [here, ...there, ...(f && M.song.value ? [{ label: 'Bring the music here', line: true, act: M.bringHere }] : [])], e)
}

/** Picks the device. Says which one it is, unless it's this one. Without others there's nothing to pick. */
export function DeviceButton({ quiet }: { quiet?: boolean }) {
  const f = M.far.value
  if (!f && !M.devices.value.length) return null
  if (f && !quiet) return <button type="button" class="chip where" aria-haspopup="menu" title="Play on another device" onClick={showDevices}><Icon name={iconOf(f.kind)} /><span>{f.kind === 'web' ? f.name.split(' on ')[0] : f.name}</span></button>
  return <button type="button" class={f ? 'icon-button where-icon away' : 'icon-button where-icon'} aria-haspopup="menu" aria-label={f ? `Plays ${where(f)}` : 'Play on another device'} title="Play on another device" onClick={showDevices}><Icon name={f ? iconOf(f.kind) : 'devices'} /></button>
}

/** One line for when the music is somewhere else and nothing here shows it. */
export function Elsewhere() {
  const f = M.far.value, d = M.elsewhere.value
  if (f) return M.song.value ? null : <div class="elsewhere"><Icon name={iconOf(f.kind)} /><span class="names"><span class="title"><span>{f.name}</span></span><span class="artist">{f.isKnown ? 'Nothing is on. What you play goes there' : 'Asking what it plays'}</span></span><button type="button" class="chip" aria-haspopup="menu" onClick={showDevices}>Change</button></div>
  // With nothing on, there's no player that could have the button.
  if (!d?.now) return M.song.value || !M.devices.value.length ? null : <div class="elsewhere"><Icon name="devices" /><span class="names"><span class="title"><span>Play on another device</span></span><span class="artist">{M.devices.value.map((o) => o.name).join(', ')}</span></span><button type="button" class="chip" aria-haspopup="menu" aria-label="Play on another device" onClick={showDevices}>Choose</button></div>
  return <div class="elsewhere"><Icon name={iconOf(d.kind)} /><span class="names"><span class="title"><span>{d.now.title}</span></span><span class="artist">Plays {where(d)}</span></span><button type="button" class="chip" aria-label={`Control ${d.name}`} onClick={() => M.control(d)}>Control</button></div>
}
