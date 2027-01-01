// Sharing a playlist with somebody, and a playlist somebody shared.
import { signal } from '@preact/signals'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Person, Role } from '../api.ts'
import * as M from '../model.ts'
import { open } from '../route.ts'
import { Icon } from './icons.tsx'
import { Button, IconButton } from './parts.tsx'

// Dark enough for white letters, and as different in lightness as that leaves room for.
const colours = ['#22594f', '#1e2a52', '#7c5c8e', '#8a3b1c', '#2f5d62', '#5b5226']
const colourOf = (p: Person) => colours[[...p.user].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % colours.length]!
export const Face = ({ of: p, small }: { of: Person; small?: boolean }) => <span class={small ? 'face small-face' : 'face'} aria-hidden="true" title={p.name} style={{ background: colourOf(p) }}>{[...(p.name === 'You' ? p.user : p.name)][0]?.toUpperCase()}</span>

export const and = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
/** One line about whose it is and who else has it. */
export function sharedLine(l: M.List): string {
  if (l.from) return `From ${l.from.owner.name}${l.from.role === 'add' ? ' · you can add songs' : ''}`
  const w = M.sharedWith(l.id)
  return w.length ? `Shared with ${and(w.map((m) => m.name))}` : ''
}

interface Sheet { id: string; what: 'share' | 'leave' }
const sheet = signal<Sheet | null>(null)
export const openShare = (id: string) => { sheet.value = { id, what: 'share' } }
export const openLeave = (id: string) => { sheet.value = { id, what: 'leave' } }

export function ShareLayer() {
  const s = sheet.value, l = s && M.list(s.id), box = useRef<HTMLDialogElement>(null), from = useRef<Element | null>(null)
  useEffect(() => { const d = box.current; if (d && !d.open) { from.current = document.activeElement; d.showModal() } }, [s])
  if (!s || !l) return null
  const close = () => { sheet.value = null; const f = from.current; if (f instanceof HTMLElement && f.isConnected) f.focus({ preventScroll: true }) }
  return <dialog ref={box} class="sheet" aria-labelledby="sheet-title" onClose={close} onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { if (e.target === e.currentTarget) close() }}>
    <div class="sheet-body">{s.what === 'leave' ? <Leave list={l} close={close} /> : l.from ? <Given list={l} /> : <Share list={l} close={close} />}</div>
    <IconButton icon="close" label="Close" class="sheet-close" onClick={close} />
  </dialog>
}

const roles: [Role, string][] = [['listen', 'Listen'], ['add', 'Listen and add songs']]
function Roles({ value, name, onPick }: { value: Role; name: string; onPick: (r: Role) => void }) {
  const under = { listen: 'Sees every song you add', add: `Can take out only what ${name.includes(' and ') ? 'they' : name} added` }
  return <fieldset class="roles"><legend>What {name} can do</legend>{roles.map(([r, label]) => <label key={r}><span><b>{label}</b><small>{under[r]}</small></span><input type="radio" name="role" checked={value === r} onChange={() => onPick(r)} /></label>)}</fieldset>
}

function Share({ list: l, close }: { list: M.List; close: () => void }) {
  const has = M.sharedWith(l.id), others = M.shares.value.people.filter((p) => !has.some((m) => m.user === p.user))
  const [chosen, choose] = useState<ReadonlySet<string>>(new Set(!has.length && others.length === 1 ? [others[0]!.user] : [])), [role, setRole] = useState<Role>('add'), [changes, setChanges] = useState(''), [busy, setBusy] = useState(false)
  const to = others.filter((p) => chosen.has(p.user)), names = and(to.map((p) => p.name))
  const run = async (f: () => Promise<boolean>, closes = false) => { setBusy(true); const ok = await f(); setBusy(false); if (ok && closes) close() }
  const pick = (u: string) => { const c = new Set(chosen); if (!c.delete(u)) c.add(u); choose(c) }
  return <><h2 id="sheet-title">Share “{l.name}”</h2>
    {has.length > 0 && <section class="has"><h3>Shared with</h3>{has.map((m) => <div key={m.user} class="with"><div class="with-row"><Face of={m} /><span class="names"><b>{m.name}</b><small>{m.role === 'add' ? `Can add songs${m.added ? ` · ${m.added} so far` : ''}` : 'Listens'}</small></span><button type="button" class="chip" aria-expanded={changes === m.user} aria-label={`Change what ${m.name} can do`} onClick={() => setChanges(changes === m.user ? '' : m.user)}>Change</button></div>
      {changes === m.user && <><Roles value={m.role} name={m.name} onPick={(r) => void run(() => M.share(l.id, m.user, r))} /><button type="button" class="button ends" disabled={busy} onClick={() => void run(() => M.stopSharing(l.id, m), has.length === 1)}>Stop sharing with {m.name}</button><p class="small-print">It goes from {m.name}'s needle within half a minute. Songs {m.name} added stay until you take them out.</p></>}</div>)}</section>}
    {others.length > 0 && <fieldset class="people"><legend>{has.length ? 'And with' : 'With'}</legend>{others.map((p) => <label key={p.user} class={chosen.has(p.user) ? 'person-pick on' : 'person-pick'}><Face of={p} />{p.name}<input type="checkbox" checked={chosen.has(p.user)} onChange={() => pick(p.user)} /></label>)}</fieldset>}
    {!others.length && !has.length && <p class="note">Nobody else has opened needle on this server yet. Once they have, they stand here.</p>}
    {to.length > 0 && <><Roles value={role} name={names} onPick={setRole} /><Button main disabled={busy} onClick={() => void run(async () => { for (const p of to) if (!(await M.share(l.id, p.user, role))) return false; return true }, true)}>Share with {names}</Button></>}
    {(others.length > 0 || has.length > 0) && <p class="small-print">It stays your playlist. You can stop sharing at any time.</p>}</>
}
/** What somebody who got it may know and do. */
function Given({ list: l }: { list: M.List }) {
  const f = l.from!
  return <><h2 id="sheet-title">“{l.name}” is {f.owner.name}'s</h2><div class="with-row"><Face of={f.owner} /><span class="names"><b>{f.owner.name}</b><small>{f.role === 'add' ? 'Lets you add songs, and take out the ones you added' : 'Lets you listen'}</small></span></div>
    <button type="button" class="button ends" onClick={() => openLeave(l.id)}>Remove from my playlists</button></>
}
function Leave({ list: l, close }: { list: M.List; close: () => void }) {
  const owner = l.from?.owner.name ?? '', [busy, setBusy] = useState(false)
  const go = async (copies: boolean) => {
    setBusy(true)
    const songs = l.songs, name = l.name
    if (await M.leaveList(l.id)) { close(); if (copies) open('playlist', M.makeList(name, songs)) } else setBusy(false)
  }
  return <><h2 id="sheet-title">Remove “{l.name}”?</h2><p>It goes from your playlists on all your devices. {owner} keeps the playlist, with the songs you added.</p>
    <div class="choices"><button type="button" class="ends" disabled={busy} onClick={() => void go(false)}>Remove from my playlists<small>{owner} can share it with you again</small></button><button type="button" disabled={busy} onClick={() => void go(true)}>Keep a copy of my own<small>Yours to change, and no longer in step with {owner}</small></button></div></>
}
export const NewSongs = ({ n }: { n: number }) => (n ? <b class="new">{n} new {n === 1 ? 'song' : 'songs'}</b> : null)
export const ShareIcon = () => <Icon name="people" />
