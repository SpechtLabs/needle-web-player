// A playlist from a description: the field for it, and the draft it turns into. The draft is a playlist page like every
// other one, only that its songs arrive by themselves and its line takes sentences.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { canCompose } from '../api.ts'
import * as C from '../compose.ts'
import * as M from '../model.ts'
import { href, open, replace } from '../route.ts'
import { clock, count, sum } from '../say.ts'
import { Icon } from './icons.tsx'
import { Note, SongList, type Row } from './list.tsx'
import { isTouch, keyName, shape } from './look.ts'
import { showMenu, type Item } from './menu.tsx'
import { Head, Scroll, SleeveHead } from './pages.tsx'
import { Button, coversOf, Mosaic } from './parts.tsx'
import { isTyping } from './typing.ts'

/** Opens it. Words to begin with only go in front of a blank field, never over something somebody wrote. */
export function openDescribe(words = '') {
  if (words.trim()) { if (C.draft.value) C.asksAgain.value = true; C.wish.value = words; C.trouble.value = null }
  open('describe')
}
export function saveDraft() { const id = C.save(); if (id) replace('playlist', id) }

export function Describe() {
  const shows = C.draft.value && !C.asksAgain.value
  // Coming back from another page, a draft is what somebody wants to see.
  useEffect(() => () => { C.asksAgain.value = false }, [])
  if (!canCompose.value && !shows) return M.state.value === 'ready' ? <Scroll class="pad"><Head title="Describe a playlist" /><Note>{"This isn't possible right now. Your server has no model to ask, or can't reach it."}</Note></Scroll> : null
  return <>{shows ? <DraftPage draft={C.draft.value!} /> : <Ask />}<div class="hidden" role="status">{C.heard.value}</div></>
}

/** A field for sentences. It grows with them, Return sends and Shift-Return begins a new line. */
function Prose({ value, set, send, label, hint, rows = 1, escape, wants, busy, describedBy }: { value: string; set: (v: string) => void; send: () => void; label: string; hint: string; rows?: number; escape: () => void; wants?: boolean; busy?: boolean; describedBy?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => { const t = ref.current; if (t && wants) { t.focus({ preventScroll: true }); t.setSelectionRange(t.value.length, t.value.length) } }, [wants])
  // Browsers that can't size it by what's in it get told.
  useLayoutEffect(() => { const t = ref.current; if (t && !CSS.supports('field-sizing', 'content')) { t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px` } }, [value])
  return <textarea ref={ref} rows={rows} value={value} placeholder={hint} aria-label={label} aria-describedby={describedBy} readOnly={busy} enterkeyhint="go" maxLength={4000} onInput={(e) => set(e.currentTarget.value)}
    onKeyDown={(e) => {
      if (e.isComposing) return
      if (e.key === 'Enter' && !e.shiftKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); send() } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); escape() }
    }} />
}

// MARK: asking

function Ask() {
  const t = C.trouble.value, words = C.wish.value, [wants, want] = useState(1), lately = M.library.value.song(M.songsLately.value[0] ?? ''), list = M.recentSources.value.find((s) => s.kind === 'playlist')
  const examples = [
    'Something for cooking on a Sunday. Warm, not too fast, about an hour.',
    ...(lately ? [`Like ${lately.title} by ${lately.artist}, but heavier and less melodic. No ballads.`] : []),
    ...(list ? [`Similar vibe to ${M.list(list.id)?.name ?? list.title}, for a long drive. Like 3 hours.`] : []),
    'Zum Einschlafen. Ruhig, ohne Gesang, eine halbe Stunde.',
  ]
  const back = () => { if (C.draft.value) { C.asksAgain.value = false; C.trouble.value = null } else if (history.length > 1) history.back(); else open('home') }
  const send = () => void C.compose(C.wish.value)
  return <Scroll class="pad" id="ask"><form class="naming asking" onSubmit={(e) => { e.preventDefault(); send() }}>
    <h1>Describe a playlist</h1>
    <Prose value={words} set={(v) => { C.wish.value = v; C.trouble.value = null }} send={send} label="Describe a playlist" hint="What's it for, and what should it sound like?" rows={3} escape={back} wants={!!wants} key={wants} describedBy="ask-more" />
    {t ? <Problem t={t} n={0} again={send} /> : <p class="meta" id="ask-more">A few sentences will do. Name a song it should be like, say what to leave out and how long.</p>}
    <div class="buttons"><Button main disabled={!words.trim()} onClick={send}>Make playlist</Button><Button onClick={back}>Cancel</Button></div>
    {!words.trim() && <section class="examples"><h2>For instance</h2><ul>{examples.map((x) => <li key={x}><button type="button" onClick={() => { C.wish.value = x; want((n) => n + 1) }}>{x}</button></li>)}</ul></section>}
    <p class="fine">Your words and the titles in your library go to the model your server is set up with. No sound, no files.</p>
  </form></Scroll>
}

function Problem({ t, n, again }: { t: NonNullable<typeof C.trouble.value>; n: number; again: () => void }) {
  const [text, button] = n ? [t.kind === 'nothing' ? 'Nothing changed.' : t.kind === 'budget' ? `The budget for this is used up for now. The ${count(n, 'song')} are kept.` : `It broke off at ${count(n, 'song')}. They're kept.`, t.kind !== 'nothing' && t.kind !== 'budget'] as const : ({
    away: ["The model can't be reached right now. Your words are still here.", true],
    budget: ["The budget for this is used up for now. Whoever runs the server can say when there's more.", false],
    busy: ["The server's busy with another playlist. Give it a minute.", true],
    refused: ["The model wouldn't take this one. Try other words.", false],
    large: ['Your library is too large for the model.', false],
    failed: ["That didn't work. Your words are still here.", true],
    slow: ['No answer after two minutes. Your words are still here.', true],
    offline: ["The server can't be reached. Your words are still here.", true],
    nothing: [`Nothing in your library fits that.${t.lacks ? ` ${t.lacks}` : ''}`, false],
  } as const)[t.kind]
  return <p class="error" role="alert">{text}{button && <> <button type="button" class="chip" onClick={again}>Try again</button></>}</p>
}

// MARK: the draft

// A row stays the same one while others come in above it.
const keys = new Map<string, number>()
const keyOf = (song: string) => { let k = keys.get(song); if (!k) keys.set(song, (k = keys.size + 1)); return k }

function DraftPage({ draft: d }: { draft: C.Draft }) {
  const page = useRef<HTMLDivElement>(null), songs = M.songsOf(d), rows: Row[] = songs.map((song) => ({ song, key: keyOf(song.id) })), n = rows.length, busy = C.isBusy.value, turn = d.turns.at(-1), isFirst = d.turns.length < 2 && !d.list
  const [names, setNames] = useState(false), t = C.trouble.value
  // On a phone the head leaves room for one song, so the page goes along with the last one as long as nobody scrolls
  // away, and then back up to what it's called.
  const near = useRef(true)
  useLayoutEffect(() => { const s = page.current?.querySelector('.scroll'); if (s && busy && isFirst && near.current && shape.value === 'phone') s.scrollTop = s.scrollHeight }, [n])
  const was = useRef(busy)
  useEffect(() => { if (was.current && !busy && isFirst && near.current && shape.value === 'phone') page.current?.querySelector('.scroll')?.scrollTo({ top: 0, behavior: 'smooth' }); was.current = busy }, [busy])
  useEffect(() => {
    const s = page.current?.querySelector('.scroll')
    if (!s) return
    const look = () => { near.current = s.scrollHeight - s.scrollTop - s.clientHeight < 140 }
    s.addEventListener('scroll', look, { passive: true })
    return () => s.removeEventListener('scroll', look)
  }, [])
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && busy && !e.defaultPrevented) { C.stop(); e.preventDefault(); e.stopPropagation() } }
  useEffect(() => { addEventListener('keydown', key, true); return () => removeEventListener('keydown', key, true) })

  const play = (from = 0) => M.put(C.source(d), d.songs, from), ids = d.songs, on = C.isOn()
  const menu = (): Item[] => [
    { label: 'Shuffle', off: !n, act: () => M.shuffle(C.source(d), ids) }, { label: 'Play next', off: !n, act: () => M.playNext(ids) }, { label: 'Add to queue', off: !n, act: () => M.addToQueue(ids) },
    { label: 'Rename', line: true, act: () => setNames(true) }, ...(d.turns.length && !d.list && canCompose.value ? [{ label: 'Edit the description', off: busy, act: C.askAnew }] : []), { label: 'Discard draft', line: true, act: () => { const l = d.list; C.discard(); if (l) replace('playlist', l) } },
  ]
  const by = d.understood || (d.turns[0] ? `“${d.turns[0].wish}”` : ''), gone = busy ? [] : M.songsOf({ songs: turn?.gone ?? [] })
  return <div class="writing drafting" ref={page}>
    <Scroll id="draft">
      <SleeveHead class={d.name ? '' : 'unnamed'} title={d.name || 'New playlist'} by={by && <span key={by} class={d.understood ? 'understood' : 'understood asked'}>{by}</span>} meta={n ? `${sum(songs)} · Not saved` : 'Not saved'} cover={coversOf(ids, 1)[0] ?? ''} art={<Mosaic songs={ids} name={n ? d.name : ''} />}
        more={(e) => showMenu(d.name || 'New playlist', menu(), e)} onRename={() => setNames(true)} rename={names ? { done: (x) => { setNames(false); if (x) C.rename(x) } } : null}>
        <div class="buttons"><Button icon="play" main disabled={!n} onClick={() => play()}>Play</Button><Button disabled={!n || busy} onClick={saveDraft}>Save</Button></div>
      </SleeveHead>
      <div class={C.isLeaving.value ? 'body leaving' : 'body'}>
        <SongList rows={rows} label={`Songs in ${d.name || 'the new playlist'}`} numbers="place" albums busy={busy} brought={C.brought.value} onOpen={play} nowKey={on && M.queue.value.current && !M.queue.value.current.added ? keyOf(M.queue.value.current.song) : -1}
          {...(busy ? {} : { remove: C.remove, move: C.move })} zone={{ id: 'draft', takes: () => !busy, drop: (x, i) => (x.from === 'draft' ? C.move(new Set(x.keys.map((k) => rows.findIndex((r) => r.key === k))), i) : C.insert(x.songs, i)) }} />
        {gone.length > 0 && <Note>Taken out: {gone.slice(0, 3).map((s) => s.title).join(', ')}{gone.length > 3 ? ` and ${gone.length - 3} more` : ''}.</Note>}
        {d.lacks && !C.isLeaving.value && <Note>{d.lacks}</Note>}
        {!n && !busy && <Note>The songs of this draft aren't in the library any more.</Note>}
      </div>
      {canCompose.value || busy ? <ChangeLine d={d} n={n} /> : <div class="body"><Note>Changing it in words isn't possible right now.</Note></div>}
      {t && !busy ? <div class="under-line"><Problem t={t} n={n} again={() => void C.compose(t.wish)} /></div>
        : !busy && canCompose.value && isFirst && <p class="hint">Say what's off: “three more”, “less melodic”, “make it 3 hours”, “add” and the name of a song.</p>}
    </Scroll>
  </div>
}

/** It takes sentences, and says how far things are where they were typed. */
function ChangeLine({ d, n }: { d: C.Draft; n: number }) {
  const phase = C.phase.value, busy = phase !== 'idle', isFirst = d.turns.length < 2 && !d.list, turn = d.turns.at(-1), typed = C.change.value, [, tick] = useState(0)
  const passed = Math.floor((Date.now() - C.since.value) / 1000)
  useEffect(() => { if (!busy) return; const i = setInterval(() => tick((x) => x + 1), 250); return () => clearInterval(i) }, [busy])
  useEffect(() => () => { isTyping.value = false }, [])
  const send = () => { if (typed.trim()) void C.compose(typed) }
  const doing = phase === 'writing' && isFirst ? (n ? `${count(n, 'song')} so far` : 'Choosing songs') : passed < 25 ? 'Reading your library' : `Still reading. ${count(M.library.value.songs.length, 'song')} take a moment.`
  const did = turn && !busy && !typed && !C.trouble.value ? (turn.isStopped ? `Stopped at ${count(n, 'song')}` : isFirst ? '' : C.said(turn)) : ''
  return <div class={`line prose${busy ? ' busy' : ''}`}>
    <span class="line-mark"><Icon name="write" /></span>
    {busy && isFirst ? <span class="line-doing">{doing}</span>
      : <Prose value={busy ? turn?.wish ?? '' : typed} set={(v) => { C.change.value = v; C.trouble.value = null }} send={send} busy={busy} label="Change it in words" hint={did && shape.value === 'phone' ? 'Change it' : 'Change it in words'} escape={() => { if (typed) C.change.value = ''; else (document.activeElement as HTMLElement | null)?.blur() }} wants={!busy && !isTouch.value && !!turn} />}
    <span class="line-end" onPointerDown={(e) => e.preventDefault()}>
      {busy ? <>{phase === 'reading' || !isFirst ? <span class="line-says" aria-hidden="true">{clock(passed)}</span> : null}<button type="button" class="chip" onClick={C.stop}>Stop</button></>
        : typed.trim() ? <button type="button" class="chip" title={`Change (${keyName.shift}↩ begins a new line)`} onClick={send}>Change</button>
          : did ? <><span class="line-says">{did}</span>{!isFirst && M.canUndo.value && <button type="button" class="chip" onClick={M.undo}>Undo</button>}</> : null}
    </span>
  </div>
}

// MARK: ways in

const standing = (d: C.Draft) => (C.isBusy.value ? (d.songs.length ? `${count(d.songs.length, 'song')} so far` : 'Being written') : `Draft · ${count(d.songs.length, 'song')}`)
export function HomeLine() {
  const d = C.draft.value
  if (!d && !canCompose.value) return null
  return <a class="line resting" href={href('describe')}><span class="line-mark"><Icon name="write" /></span><span class="line-doing">{d ? d.name || 'New playlist' : 'Describe a playlist'}</span>{d && <span class="line-says">{standing(d)}</span>}</a>
}
export function SideDraft({ on }: { on: 'page' | undefined }) {
  const d = C.draft.value
  if (!d && !canCompose.value) return null
  return <a class={d ? 'side-draft' : 'side-draft side-new'} href={href('describe')} aria-current={on}><Icon name="write" /><span>{d ? d.name || 'New playlist' : 'Describe a playlist'}</span>{d && <small>Draft</small>}</a>
}
export function DraftTile() {
  const d = C.draft.value
  if (!d) return null
  return <div class="tile"><a href={href('describe')}><Mosaic songs={d.songs} name={d.name || 'New playlist'} /><span class="tile-title"><span>{d.name || 'New playlist'}</span></span><span class="tile-sub">{standing(d)}</span></a></div>
}
