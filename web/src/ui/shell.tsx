import { useEffect, useRef, useState } from 'preact/hooks'
import { unsaved } from '../compose.ts'
import * as M from '../model.ts'
import { at, href, open, openPlayer, pageKey, showsPlayer, type Page } from '../route.ts'
import { count } from '../say.ts'
import { signIn } from '../api.ts'
import { isStraight } from '../rest.ts'
import { fold, follow, isAway, isFolded } from './bar.ts'
import { Describe, Kept, showsUnsaved, SideDescribe, SideDrafts } from './describe.tsx'
import { DragLayer, zone } from './drag.tsx'
import { Bars, Icon, type IconName } from './icons.tsx'
import { hitsBeside, Results } from './line.tsx'
import { isTouch, shape } from './look.ts'
import { MenuLayer, showMenu } from './menu.tsx'
import * as P from './pages.tsx'
import { Column, Dock, Mini, PlayerPage } from './player.tsx'
import { beginList, isTyping, saysInLine } from './typing.ts'
import { ShareLayer } from './share.tsx'

function Current() {
  const { page, id } = at.value
  switch (page) {
    case 'home': return <P.Home />
    case 'search': return <P.Search />
    case 'playlists': return <P.Playlists />
    case 'playlist': return <P.PlaylistPage id={id} />
    case 'new': return <P.NewList />
    case 'describe': return <Describe />
    case 'songs': return <P.Songs />
    case 'albums': return <P.Albums />
    case 'album': return <P.AlbumPage id={id} />
    case 'artists': return <P.Artists />
    case 'artist': return <P.ArtistPage id={id} />
    case 'together': return <P.TogetherPage id={id} />
    case 'favorites': return <P.Favorites />
    case 'library': return <P.LibraryFront />
    case 'queue': return <P.QueuePage />
    case 'settings': return <P.Settings />
  }
}

const places: [Page, string, IconName][] = [['home', 'Home', 'home'], ['search', 'Search', 'search'], ['queue', 'Queue', 'queue'], ['favorites', 'Favorites', 'heart'], ['songs', 'Songs', 'songs'], ['albums', 'Albums', 'albums'], ['artists', 'Artists', 'artists']]
function Sidebar() {
  const on = (p: Page, id = '') => (at.value.page === p && at.value.id === id ? 'page' : undefined), waits = M.queue.value.added.length, queue = useRef<HTMLAnchorElement>(null)
  useEffect(() => zone(queue.current, { id: 'side queue', takes: (d) => d.from !== 'queue', drop: (d) => M.addToQueue(d.songs) }))
  return <nav class="side" aria-label="Places">
    <div class="side-scroll">
      <button type="button" class="side-now" onClick={openPlayer}><Icon name="playing" /><span>Now playing</span></button>
      {places.map(([p, name, icon]) => <a key={p} href={href(p)} aria-current={on(p)} ref={p === 'queue' ? queue : undefined}><Icon name={icon} /><span>{name}</span>{p === 'queue' && waits > 0 && <small aria-label={count(waits, 'song')}>{waits}</small>}</a>)}
      <SideDrafts />
      <h2><a href={href('playlists')} aria-current={on('playlists')}>Playlists</a></h2>
      {[...M.lists.value, ...M.theirs.value].map((l) => <SideList key={l.id} list={l} now={on('playlist', l.id)} />)}
      <button type="button" class="side-new" onClick={() => beginList()} aria-current={on('new')}><Icon name="plus" /><span>New playlist</span></button>
      <SideDescribe />
    </div>
    <Standing />
    <a href={href('settings')} aria-current={on('settings')}><Icon name="settings" /><span>Settings</span></a>
  </nav>
}
function SideList({ list: l, now }: { list: M.List; now: 'page' | undefined }) {
  const ref = useRef<HTMLAnchorElement>(null)
  useEffect(() => zone(ref.current, { id: `side ${l.id}`, takes: (d) => M.canAdd(l) && d.from !== `list ${l.id}`, drop: (d) => M.addToList(l.id, d.songs) }))
  return <a ref={ref} class="side-list" href={href('playlist', l.id)} aria-current={now} draggable={false} onContextMenu={(e) => showMenu(l.name, P.listItems(l), e)}><span>{l.name}</span>{l.from && <span class="side-from" title={`From ${l.from.owner.name}`}><Icon name="people" /><span class="hidden">from {l.from.owner.name}</span></span>}{M.isOn('playlist', l.id) && <Bars still />}</a>
}
/** Says when something isn't as usual. Otherwise it's empty. */
function Standing() {
  const n = M.waiting.value
  return M.isOffline.value ? <p class="standing" role="status">The server can't be reached.{n > 0 ? ` ${count(n, 'playlist')} will be sent when it's back.` : ''}</p> : null
}
let lastTab: Page = 'home'
function Tabs() {
  // An album opened from Home belongs to Home until another tab is picked.
  const p = at.value.page, root = p === 'home' || p === 'search' || p === 'playlists' || p === 'library' ? p : p === 'songs' || p === 'albums' || p === 'artists' ? 'library' : p === 'describe' || p === 'new' ? 'playlists' : null, tab = root ?? lastTab
  useEffect(() => { lastTab = tab })
  const tabs: [string, Page, string, IconName][] = [['home', 'home', 'Home', 'home'], ['playlists', 'playlists', 'Playlists', 'lists'], ['library', 'library', 'Library', 'library'], ['search', 'search', 'Search', 'search']]
  // Folded, the one somebody is in stays on the left and opens the others again. Search always has its place on the right.
  const left = tab === 'search' ? 'home' : tab
  return <nav class="tabs" aria-label="Places">{tabs.map(([k, to, name, icon]) => <a key={k} href={href(to)} aria-current={tab === k ? 'page' : undefined} aria-expanded={isFolded.value && left === k ? false : undefined} class={left === k ? 'left' : undefined} onClick={(e) => { if (isFolded.value && left === k) { e.preventDefault(); fold(false) } }}><Icon name={icon} /><span>{name}</span>{k === 'playlists' && unsaved.value.length > 0 && <i class="dot"><span class="hidden">{unsaved.value.length} not saved</span></i>}</a>)}</nav>
}
/** What just happened, where no line is there to say it. The hidden copy is for screen readers and always there. */
function Says() {
  const m = M.message.value, inLine = saysInLine.value && !m?.open
  return <><div class="hidden" role="status">{m?.save ? `${m.text} isn't saved, and it's kept in Playlists` : m?.text}</div>
    {m?.save ? !showsUnsaved() && <Kept id={m.save} /> : m && !inLine && <div class="toast"><span aria-hidden="true">{m.text}</span>{m.undo && <button type="button" class="chip" onClick={M.undo}>Undo</button>}{m.open && <button type="button" class="chip" onClick={() => { M.message.value = null; open(...m.open!) }}>Open</button>}{m.again && <button type="button" class="chip" onClick={() => M.addToList(m.again![0]!, m.again!.slice(1), undefined, true)}>Add again</button>}</div>}</>
}

export function App() {
  const s = M.state.value, sh = shape.value, page = useRef<HTMLElement>(null)
  // A link that's gone with its page would leave the keyboard nowhere.
  useEffect(() => { if (document.activeElement === document.body) page.current?.focus({ preventScroll: true }) }, [at.value])
  if (s === 'starting') return null
  if (s === 'signedOut') return isStraight() ? <Stranger /> : <SignIn />
  if (s === 'reading') return <div class="reading"><h1>Reading your library</h1><p role="status">{M.isOffline.value ? "Navidrome doesn't answer. Trying again in a few seconds." : M.progress.value ? count(M.progress.value, 'song') : 'One moment.'}</p></div>
  const typing = isTouch.value && sh !== 'wide' && isTyping.value, covered = showsPlayer.value, bar = sh === 'phone' && !!M.song.value && !isAway.value, folded = bar && isFolded.value
  return <>
    <div class={`app ${sh}${typing ? ' typing' : ''}${folded ? ' folded' : ''}${sh === 'phone' && !bar ? ' bare' : ''}`} inert={covered}>
      <button type="button" class="skip" onClick={() => page.current?.focus()}>Skip to the page</button>
      {sh !== 'phone' && <Sidebar />}
      <main class="page" ref={page} tabIndex={-1} key={pageKey.value} onScrollCapture={follow}><Current /></main>
      {sh === 'wide' && <aside class="column"><Column alone={at.value.page === 'queue' && !hitsBeside()}>{hitsBeside() ? <div class="scroll beside"><Results /></div> : undefined}</Column></aside>}
      {sh === 'mid' && !typing && <Dock />}
      {sh === 'phone' && !(typing || isTyping.value) && <div class="thumb"><Mini /><Tabs /></div>}
    </div>
    {covered && <PlayerPage />}
    <Says /><ShareLayer /><MenuLayer /><DragLayer />
  </>
}

/** The proxy signs people in, so there's nothing to type here. */
function Stranger() {
  return <main class="sign-in"><form>
    <h1>needle</h1><p class="meta">Navidrome doesn't know you.</p>
    <p class="error" role="alert">Your sign-in comes from the proxy in front of this page, and either it named nobody or Navidrome has no account for the name.</p>
    <a class="button main" href="app/">Open Navidrome</a>
  </form></main>
}
function SignIn() {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const go = async (e: SubmitEvent) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget as HTMLFormElement), user = String(f.get('user')).trim()
    setBusy(true); setError('')
    try { await signIn(user, String(f.get('password'))); await M.enter(user) } catch (x) { setError(x instanceof Error ? x.message : 'That went wrong.') } finally { setBusy(false) }
  }
  return <main class="sign-in"><form onSubmit={go}>
    <h1>needle</h1><p class="meta">Sign in with your Navidrome account.</p>
    <label>Name<input name="user" required autocomplete="username" autocapitalize="off" spellcheck={false} autofocus /></label>
    <label>Password<input name="password" type="password" required autocomplete="current-password" /></label>
    <p class="error" role="alert">{error}</p>
    <button class="button main" disabled={busy}>{busy ? 'Signing in' : 'Sign in'}</button>
    <p class="fine">Your password stays in this browser. The server gets a token made from it.</p>
  </form></main>
}
