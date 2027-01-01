// A playlist from a description: the field for it, and the draft it turns into. The draft is a playlist page like every
// other one, only that its songs arrive by themselves and its line takes sentences.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { canCompose } from '../api.ts'
import * as C from '../compose.ts'
import * as M from '../model.ts'
import { at, href, open, replace } from '../route.ts'
import { clock, count, length, sum } from '../say.ts'
import { Icon } from './icons.tsx'
import { Note, SongList, type Row } from './list.tsx'
import { groundOf, isTouch, keyName, shape } from './look.ts'
import { showMenu, type Item } from './menu.tsx'
import { Head, Scroll, SleeveHead } from './pages.tsx'
import { Button, coversOf, Mosaic } from './parts.tsx'
import { isTyping } from './typing.ts'

/** Opens the field for a new one. Words to begin with stand in it, and the ones that were there can be had back. */
export function openDescribe(words = '') {
  const was = C.wish.value
  if (words.trim() && words !== was) {
    C.wish.value = words; C.trouble.value = null
    if (was.trim()) { M.step('Other words', () => { C.wish.value = was }); M.say('Your other words made room', { undo: true }) }
  }
  C.asksAgain.value = ''
  open('describe')
}
export const openDraft = (id: string) => open('describe', id)
export function changeInWords(l: M.List) { openDraft(C.beginWith(l)) }
export function saveDraft() { const d = C.draft.value; if (d) saveOne(d) }
/** From wherever it's offered. */
export function saveOne(d: C.Draft) {
  const isHere = C.draft.value?.id === d.id, id = C.save(d)
  if (id && isHere) replace('playlist', id); else if (id) M.say('Saved to your playlists', { open: ['playlist', id] })
}

export function Describe() {
  const { id } = at.value, d = C.draft.value, asks = !id || (!!d && C.asksAgain.value === id)
  // Before the page is drawn: somebody may be gone again before an effect would have run.
  useLayoutEffect(() => () => { C.asksAgain.value = ''; C.leave(id); C.remind(id, nameOf) }, [])
  const shown = id && !d ? <Gone /> : asks ? (canCompose.value ? <Ask d={d} /> : <Scroll class="pad"><Head title="Describe a playlist" /><Note>{"This isn't possible right now. Your server has no model to ask, or can't reach it."}</Note></Scroll>) : <DraftPage draft={d!} />
  return <>{shown}<div class="hidden" role="status">{C.heard.value}</div></>
}
const Gone = () => <Scroll class="pad"><Head title="This draft is gone" meta="It was saved or discarded." /></Scroll>

const longest = 4000
/** A field for sentences. It grows with them, Return sends and Shift-Return begins a new line. */
function Prose({ value, set, send, label, hint, rows = 1, escape, wants, busy, describedBy }: { value: string; set: (v: string) => void; send: () => void; label: string; hint: string; rows?: number; escape: () => void; wants?: boolean; busy?: boolean; describedBy?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => { const t = ref.current; if (t && wants) { t.focus({ preventScroll: true }); t.setSelectionRange(t.value.length, t.value.length) } }, [wants])
  // Browsers that can't size it by what's in it get told.
  useLayoutEffect(() => { const t = ref.current; if (t && !CSS.supports('field-sizing', 'content')) { t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px` } }, [value])
  return <textarea ref={ref} rows={rows} value={value} placeholder={hint} aria-label={label} aria-describedby={describedBy} readOnly={busy} enterkeyhint="go" maxLength={longest} onInput={(e) => set(e.currentTarget.value)}
    onKeyDown={(e) => {
      if (e.isComposing) return
      if (e.key === 'Enter' && !e.shiftKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); send() } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); escape() }
    }} />
}

// MARK: asking

function Ask({ d }: { d?: C.Draft }) {
  const t = C.trouble.value, words = C.wish.value, [wants, want] = useState(!d && shape.value === 'phone' && C.unsaved.value.length ? 0 : 1), blocked = C.isBusy.value, lately = M.library.value.song(M.songsLately.value[0] ?? ''), list = M.recentSources.value.find((s) => s.kind === 'playlist')
  const examples = [
    'Something for cooking on a Sunday. Warm, not too fast, about an hour.',
    ...(lately ? [`Like ${lately.title} by ${lately.artist}, but heavier and less melodic. No ballads.`] : []),
    ...(list ? [`Similar vibe to ${M.list(list.id)?.name ?? list.title}, for a long drive. Like 3 hours.`] : []),
    'Zum Einschlafen. Ruhig, ohne Gesang, eine halbe Stunde.',
  ]
  const back = () => { if (d) { C.asksAgain.value = ''; C.trouble.value = null } else if (history.length > 1) history.back(); else open('home') }
  const send = () => void C.compose(C.wish.value, d?.id)
  return <Scroll class="pad" id="ask"><form class="naming asking" onSubmit={(e) => { e.preventDefault(); send() }}>
    <h1>Describe a playlist</h1>
    <Prose value={words} set={(v) => { C.wish.value = v; C.trouble.value = null }} send={send} label="Describe a playlist" hint="What's it for, and what should it sound like?" rows={3} escape={back} wants={!!wants} key={wants} describedBy="ask-more" />
    {t ? <Problem t={t} again={send} /> : words.length >= longest ? <p class="meta" id="ask-more">That's as much as fits in here.</p> : blocked ? <p class="meta" id="ask-more">{writes()} is being written. This one can start right after it.</p> : <p class="meta" id="ask-more">A few sentences will do. Name a song it should be like, say what to leave out and how long.</p>}
    <div class="buttons"><Button main disabled={!words.trim()} onClick={send}>{blocked ? 'Make it next' : 'Make playlist'}</Button><Button onClick={back}>Cancel</Button></div>
    {!d && <Unsaved />}
    {!words.trim() && !(shape.value === 'phone' && !d && C.unsaved.value.length > 0) && <section class="examples"><h2>For instance</h2><ul>{examples.map((x) => <li key={x}><button type="button" onClick={() => { C.wish.value = x; want((n) => n + 1) }}>{x}</button></li>)}</ul></section>}
    <p class="fine">Your words and the titles in your library go to the model your server is set up with. No sound, no files.</p>
  </form></Scroll>
}

function Problem({ t, again }: { t: C.Trouble; again: () => void }) {
  const [text, button] = ({
    away: ["The model can't be reached right now. Your words are still here.", true],
    budget: ["The budget for this is used up for now. Whoever runs the server can say when there's more.", false],
    busy: ["The server's busy with another playlist. Give it a minute.", true],
    refused: ["The model wouldn't take this one. Try other words.", false],
    large: ['Your library is too large for the model.', false],
    failed: ["That didn't work. Your words are still here.", true],
    slow: ['No answer after two minutes. Your words are still here.', true],
    offline: ["The server can't be reached. Your words are still here.", true],
    cut: ['The page was closed before the first song. Your words are still here.', true],
    nothing: [`Nothing in your library fits that.${t.lacks ? ` ${t.lacks}` : ''}`, false],
  } as const)[t.kind]
  return <p class="error" role="alert">{text}{button && <> <button type="button" class="chip" onClick={again}>Try again</button></>}</p>
}

/** What's to say about a draft: what just happened to it, what went wrong, or what the last wish brought. */
const writes = () => { const d = C.find(C.writing.value); return d?.name ? `“${d.name}”` : 'Another playlist' }
interface News { isPlain?: boolean; text: string; isBad?: boolean; button?: [string, () => void] }
function news(d: C.Draft): News | null {
  const m = M.message.value, t = d.trouble, n = d.songs.length, turn = d.turns.at(-1), goOn: News['button'] = ['Go on', () => void C.goOn(d)], can = canCompose.value && !C.isBusy.value
  if (d.waits) return C.isBusy.value ? { text: `Starts by itself after ${writes() === 'Another playlist' ? 'the one before it' : writes()}.`, button: ['Take back', () => C.takeBack(d)] } : { text: "This one hasn't started yet.", button: can ? ['Start', () => C.start(d)] : ['Take back', () => C.takeBack(d)] }
  if (C.isElsewhere(d)) return { text: 'Being written in another window.' }
  if (m && !m.open) return { text: m.text, ...(m.undo ? { button: ['Undo', M.undo] as const } : {}) } as News
  if (t?.did) {
    const kept = C.isChanged(d) ? `That change broke off. So far: ${C.said(turn!) || 'nothing'}.` : `It broke off at ${count(n, 'song')}. They're kept.`
    return t.kind === 'budget' ? { isBad: true, text: `The budget for this is used up for now. The ${count(n, 'song')} are kept.` } : { isBad: true, text: kept, button: can ? goOn : undefined }
  }
  if (t) {
    if (C.isBlank(d)) return { isBad: true, text: t.kind === 'nothing' ? `Nothing in your library fits that. ${t.lacks ?? ''}` : t.kind === 'budget' ? 'The budget for this is used up for now. Your words are still here.' : t.kind === 'refused' ? "The model wouldn't take this one. Try other words." : "That didn't work. Your words are still here.", button: can && t.kind !== 'nothing' && t.kind !== 'refused' && t.kind !== 'budget' ? ['Try again', () => void C.change(d, d.typed || t.wish)] : undefined }
    const again: News['button'] = can ? ['Try again', () => void C.change(d, d.typed || t.wish)] : undefined
    return t.kind === 'nothing' ? { text: `Nothing changed. ${t.lacks ?? ''}`, isBad: true }
      : t.kind === 'budget' ? { isBad: true, text: 'The budget for this is used up for now, so nothing changed. Your words are still here.' }
        : t.kind === 'refused' ? { isBad: true, text: "The model wouldn't take that, so nothing changed. Try other words." }
          : { isBad: true, text: "That change didn't go through. Your words are still here.", button: again }
  }
  if (!turn || d.typed.trim()) return null
  const songs = M.songsOf(d), seconds = songs.reduce((x, s) => x + s.seconds, 0), { minutes, songs: wanted } = d.goal ?? {}
  const isShort = minutes ? seconds < minutes * 60 * .94 : wanted ? n < wanted : false, isOver = minutes ? seconds > minutes * 66 : false, size = minutes && isShort ? `${count(n, 'song')} · ${length(seconds)} of ${length(minutes * 60)}` : wanted && isShort ? `${n} of ${count(wanted, 'song')}` : minutes && isOver ? `${sum(songs)}, longer than the ${length(minutes * 60)} you asked for` : sum(songs)
  // Once seen it only repeats the head, unless there's something left to do.
  if (d.isSeen && !isShort && !turn.isStopped) return null
  if (C.isChanged(d)) return { text: [turn.isStopped ? 'Stopped.' : turn.understood, `${C.said(turn) || 'Nothing changed'}.`].filter(Boolean).join(' '), button: M.canUndo.value ? ['Undo', M.undo] : undefined }
  return turn.isStopped ? { text: `Stopped at ${count(n, 'song')}`, button: can ? goOn : undefined } : { text: `Done · ${size}`, button: isShort && can ? goOn : undefined, isPlain: !isShort && !isOver }
}

// MARK: the draft

// A row stays the same one while others come in above it.
const keys = new Map<string, number>()
const keyOf = (song: string) => { let k = keys.get(song); if (!k) keys.set(song, (k = keys.size + 1)); return k }

function DraftPage({ draft: d }: { draft: C.Draft }) {
  const page = useRef<HTMLDivElement>(null), songs = M.songsOf(d), rows: Row[] = songs.map((song) => ({ song, key: keyOf(song.id) })), n = rows.length, busy = C.writing.value === d.id, turn = d.turns.at(-1), isFirst = !C.isChanged(d)
  const [names, setNames] = useState(false)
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
  // By hand only. The page also scrolls by itself.
  const scrolls = () => { if (!busy && news(d)?.isPlain) C.seen(d.id) }
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && busy && !e.defaultPrevented) { C.stop(); e.preventDefault(); e.stopPropagation() } }
  useEffect(() => { addEventListener('keydown', key, true); return () => removeEventListener('keydown', key, true) })

  const play = (from = 0) => M.put(C.source(d), d.songs, from), ids = d.songs, on = C.isOn(d), plays = on && M.player.playing.value, leaves = busy && C.isLeaving.value
  const menu = (): Item[] => [
    { label: 'Shuffle', off: !n, act: () => M.shuffle(C.source(d), ids) }, { label: 'Play next', off: !n, act: () => M.playNext(ids) }, { label: 'Add to queue', off: !n, act: () => M.addToQueue(ids) },
    { label: 'Rename', line: true, act: () => setNames(true) }, ...(d.turns.length && !d.list && canCompose.value ? [{ label: 'Edit the description', off: busy, act: () => C.askAnew(d) }] : []), { label: 'Discard draft', line: true, act: () => { const l = d.list; C.discard(d); if (l && M.list(l)) replace('playlist', l); else replace('describe') } },
  ]
  const meta = d.waits ? 'Waits its turn' : d.list && M.list(d.list) ? (C.isUntouched(d) ? 'No changes yet' : 'Changes not saved') : 'Not saved', by = d.understood || (d.waits || d.turns[0] ? `“${d.waits ?? d.turns[0]!.wish}”` : ''), gone = busy ? [] : M.songsOf({ songs: turn?.gone ?? [] })
  return <div class="writing drafting" ref={page} onWheel={scrolls} onTouchMove={scrolls}>
    <Scroll id={`draft ${d.id}`}>
      <SleeveHead class={d.name ? '' : 'unnamed'} title={d.name || 'New playlist'} by={(by || d.lacks) && <>{by && <span key={by} class={d.understood ? 'understood' : 'understood asked'}>{by}</span>}{d.lacks && !leaves && <span class="understood lacks">{d.lacks}</span>}</>} meta={n ? `${sum(songs)} · ${meta}` : meta} cover={coversOf(ids, 1)[0] ?? ''} art={<Mosaic songs={ids} name={n ? d.name : ''} />}
        more={(e) => showMenu(d.name || 'New playlist', menu(), e)} onRename={() => setNames(true)} rename={names ? { done: (x) => { setNames(false); if (x) C.rename(d, x); document.querySelector<HTMLElement>('.page')?.focus({ preventScroll: true }) } } : null}>
        <div class="buttons"><Button icon={plays ? 'pause' : 'play'} main disabled={!n} onClick={() => (on ? M.toggle() : play())}>{plays ? 'Pause' : 'Play'}</Button><Button disabled={!n || busy || !!d.waits || C.isElsewhere(d)} onClick={saveDraft}>Save</Button></div>
      </SleeveHead>
      <div class={leaves ? 'body leaving' : 'body'}>
        <SongList rows={rows} label={`Songs in ${d.name || 'the new playlist'}`} numbers="place" albums busy={busy} brought={C.brought(d)} onOpen={play} nowKey={on && M.queue.value.current && !M.queue.value.current.added ? keyOf(M.queue.value.current.song) : -1}
          {...(busy ? {} : { remove: (p: ReadonlySet<number>) => C.remove(d, p), move: (p: ReadonlySet<number>, i: number) => C.move(d, p, i) })} zone={{ id: `draft ${d.id}`, takes: () => !busy, drop: (x, i) => (x.from === `draft ${d.id}` ? C.move(d, new Set(x.keys.map((k) => rows.findIndex((r) => r.key === k))), i) : C.insert(d, x.songs, i)) }} />
        {gone.length > 0 && <Note>Taken out: {gone.slice(0, 3).map((s) => s.title).join(', ')}{gone.length > 3 ? ` and ${gone.length - 3} more` : ''}.</Note>}
        {!n && !busy && d.turns.length > 0 && !C.isElsewhere(d) && <Note>The songs of this draft aren't in the library any more.</Note>}
      </div>
      {canCompose.value || busy ? <ChangeLine d={d} n={n} busy={busy} /> : <div class="body"><Note>Changing it in words isn't possible right now.</Note></div>}
      {busy && isFirst && !n && <Patience />}
      {!busy && canCompose.value && isFirst && !d.trouble && !d.waits && !C.isBlank(d) && <p class="hint">Say what's off: “three more”, “less melodic”, “make it 3 hours”, “add” and the name of a song.</p>}
    </Scroll>
  </div>
}

/** After a few seconds: how long it took the last time, and that nobody has to wait here. */
function Patience() {
  const [shows, show] = useState(false), last = C.took.value[0]
  useEffect(() => { const t = setTimeout(() => show(true), Math.max(0, C.since.value + 3000 - Date.now())); return () => clearTimeout(t) }, [])
  return shows ? <p class="hint patience">{last ? `The last one took ${last < 90 ? count(last, 'second') : `about ${Math.round(last / 60)} minutes`}. ` : ''}needle says when it's ready, wherever you are.</p> : null
}

/** What's to say, in three lines at most until somebody wants all of it. */
function Says({ n }: { n: News }) {
  const ref = useRef<HTMLParagraphElement>(null), [isLong, long] = useState(false), [all, showAll] = useState(false)
  useLayoutEffect(() => { showAll(false); const p = ref.current; if (p) long(p.scrollHeight > p.clientHeight + 2) }, [n.text])
  return <p ref={ref} class={all ? 'all' : ''} role={n.isBad ? 'alert' : undefined}>{n.text}{isLong && <button type="button" class="says-all" aria-expanded={all} aria-label={all ? 'Show less' : 'Show all of it'} onClick={() => showAll(!all)} />}</p>
}

/** It takes sentences. What came of the last one stands on top of it, so it's seen wherever the page is scrolled to. */
function ChangeLine({ d, n, busy }: { d: C.Draft; n: number; busy: boolean }) {
  const phase = C.phase.value, isFirst = !C.isChanged(d), turn = d.turns.at(-1), { typed } = d, [, tick] = useState(0), blocked = C.isBusy.value && !busy, closed = !!d.waits || C.isElsewhere(d)
  const passed = Math.floor((Date.now() - C.since.value) / 1000), says = busy ? null : news(d)
  useEffect(() => { if (!busy) return; const i = setInterval(() => tick((x) => x + 1), 250); return () => clearInterval(i) }, [busy])
  useEffect(() => () => { isTyping.value = false }, [])
  const send = () => { if (typed.trim()) void C.change(d, typed) }
  const doing = phase === 'writing' && isFirst ? (n ? `${count(n, 'song')} so far${C.isFilling.value ? ` · finding more${goalOf(d)}` : ''}` : 'Choosing songs') : phase !== 'reading' ? (passed < 40 ? 'Choosing songs' : 'Still choosing songs') : passed < 25 ? 'Reading your library' : `Still reading. ${count(M.library.value.songs.length, 'song')} take a moment.`
  return <div class={`line prose${busy ? ' busy' : ''}${says?.isBad ? ' bad' : ''}${closed ? ' closed' : ''}`}>
    {says && <div class="line-news"><Says n={says} />{says.button && <button type="button" class="chip" onPointerDown={(e) => e.preventDefault()} onClick={says.button[1]}>{says.button[0]}</button>}</div>}
    {closed ? null : <><span class="line-mark"><Icon name="write" /></span>
    {busy && isFirst ? <span class="line-doing">{doing}</span>
      : <Prose value={busy ? turn?.wish ?? '' : typed} set={(v) => C.type(d.id, v)} send={send} busy={busy} label="Change it in words" hint="Change it in words" escape={() => { if (typed) C.type(d.id, ''); else (document.activeElement as HTMLElement | null)?.blur() }} wants={!busy && !isTouch.value && (!!turn || !!d.list)} />}
    <span class="line-end" onPointerDown={(e) => e.preventDefault()}>
      {busy ? <><span class="line-says" aria-hidden="true">{clock(passed)}</span><button type="button" class="chip" onClick={C.stop}>Stop</button></>
        : typed.trim() ? <button type="button" class="chip" disabled={blocked} title={blocked ? 'Another playlist is being written' : `Change (${keyName.shift}↩ begins a new line)`} onClick={send}>Change</button> : null}
    </span></>}
  </div>
}

const goalOf = (d: C.Draft) => (d.goal?.minutes ? ` for ${length(d.goal.minutes * 60)}` : d.goal?.songs ? ` for ${count(d.goal.songs, 'song')}` : '')

// MARK: ways in

const nameOf = (d: C.Draft) => d.name || d.waits || d.turns[0]?.wish || d.typed || 'New playlist'
/** "12 songs · 45 minutes", or why there's less. */
function standing(d: C.Draft): string {
  const n = count(d.songs.length, 'song')
  if (d.waits) return 'Next'
  if (d.isOpen) return d.songs.length ? `${n} so far` : 'Being written'
  if (d.trouble?.did) return `Broke off after ${n}`
  if (!d.songs.length) return d.trouble ? 'Broke off before the first song' : 'No songs in it'
  return sum(M.songsOf(d))
}
const wishOf = (d: C.Draft) => d.waits ?? d.turns[0]?.wish ?? ''
const again = (d: C.Draft) => { C.finishRest(d); openDraft(d.id) }
const play = (d: C.Draft) => (C.isOn(d) ? M.toggle() : M.put(C.source(d), d.songs))
const plays = (d: C.Draft) => C.isOn(d) && M.player.playing.value
const draftMenu = (d: C.Draft): Item[] => [...(d.songs.length ? [{ label: 'Play', act: () => M.put(C.source(d), d.songs) }] : []), ...(C.canSave(d) ? [{ label: 'Save', act: () => saveOne(d) }] : []), { label: 'Discard draft', line: true, act: () => C.discard(d) }]

/** All that aren't saved with their covers, each a step away. On a phone there's room for one button: it saves, or it plays. */
export function Unsaved({ saves }: { saves?: boolean }) {
  const all = C.unsaved.value, phone = shape.value === 'phone'
  if (!all.length) return null
  return <section class="unsaved"><h2>Not saved yet</h2><ul>{all.map((d) => {
    const left = C.rest(d), name = nameOf(d), wish = wishOf(d)
    return <li key={d.id} onContextMenu={(e) => showMenu(name, draftMenu(d), e)}><a href={href('describe', d.id)}><Mosaic songs={d.songs} size={160} /><span class="names"><b>{name}</b>{!phone && d.name && wish && <span>“{wish}”</span>}<small>{standing(d)}</small></span></a>
      {left ? <button type="button" class="button" aria-label={`${left === 'Retry' ? 'Retry' : 'Go on with'} ${name}`} onClick={() => again(d)}>{left}</button> : C.canSave(d) && <>
        {(!phone || !saves) && <button type="button" class="button" aria-label={`${plays(d) ? 'Pause' : 'Play'} ${name}`} onClick={() => play(d)}>{phone ? <Icon name={plays(d) ? 'pause' : 'play'} /> : plays(d) ? 'Pause' : 'Play'}</button>}
        {(!phone || saves) && <button type="button" class={phone ? 'button' : 'button main'} aria-label={`Save ${name}`} onClick={() => saveOne(d)}>Save</button>}</>}</li>
  })}</ul></section>
}
/** On Home, above everything else: the newest one. */
export function UnsavedCard() {
  const all = C.unsaved.value, d = all.find((x) => x.songs.length) ?? all[0], g = groundOf(d ? coversOf(d.songs, 1)[0] ?? '' : '')
  if (!d) return null
  const left = C.rest(d)
  return <section class={`unsaved-card ${g.class}`} style={g.style} aria-label="Not saved yet" onContextMenu={(e) => showMenu(nameOf(d), draftMenu(d), e)}>
    <a href={href('describe', d.id)}><Mosaic songs={d.songs} /><span class="names"><small>Not saved yet</small><b>{nameOf(d)}</b><small>{standing(d)}</small></span></a>
    {left ? <div class="buttons"><Button main onClick={() => again(d)}>{left}</Button></div> : C.canSave(d) && <div class="buttons"><Button main icon={plays(d) ? 'pause' : 'play'} onClick={() => play(d)}>{plays(d) ? 'Pause' : 'Play'}</Button><Button onClick={() => saveOne(d)}>Save</Button></div>}
  </section>
}
/** On Home: the way to the others that aren't saved, and to a new one. */
export function HomeLine() {
  const more = C.unsaved.value.length - 1
  if (more < 1 && !canCompose.value) return null
  return <div class="home-lines">{more > 0 && <a class="line resting" href={href('playlists')}><span class="line-mark"><Icon name="lists" /></span><span class="line-doing">{more} more not saved</span><span class="line-says"><Icon name="right" /></span></a>}
    {canCompose.value && <a class="line resting" href={href('describe')}><span class="line-mark"><Icon name="write" /></span><span class="line-doing">Describe a playlist</span></a>}</div>
}
export const SideDescribe = () => canCompose.value ? <a class="side-new" href={href('describe')} aria-current={at.value.page === 'describe' && !at.value.id ? 'page' : undefined}><Icon name="write" /><span>Describe a playlist</span></a> : null
export function SideDrafts() {
  const all = C.unsaved.value
  if (!all.length) return null
  return <><h2>Not saved yet</h2>{all.map((d) => <a key={d.id} class="side-draft" href={href('describe', d.id)} aria-current={at.value.page === 'describe' && at.value.id === d.id ? 'page' : undefined} onContextMenu={(e) => showMenu(nameOf(d), draftMenu(d), e)}><Mosaic songs={d.songs} size={160} /><span class="names"><span>{nameOf(d)}</span><small>{standing(d)}</small></span></a>)}</>
}
export const showsUnsaved = () => C.hasThem(at.value.page)
/** Says where a list stays that somebody just went away from, and saves it from there. */
export function Kept({ id }: { id: string }) {
  const d = C.find(id)
  if (!d) return null
  return <div class="toast kept"><a href={href('describe', id)} onClick={() => { M.message.value = null }}><Mosaic songs={d.songs} size={160} /><span class="names"><b>{nameOf(d)}</b><small>Not saved, kept in Playlists</small></span></a><button type="button" class="chip" onClick={() => saveOne(d)}>Save</button></div>
}
