import { signal } from '@preact/signals'
import { Fragment, type ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { byName, credit, fit, isListed, newest, peopleOf, type Album, type Song } from '../library.ts'
import { recentAlbums } from '../marks.ts'
import * as M from '../model.ts'
import { upcoming, type Entry } from '../queue.ts'
import { isStraight } from '../rest.ts'
import { recall, remember } from '../store.ts'
import { at, href, open, pageKey, replace, type Page } from '../route.ts'
import { count, day, length, sum } from '../say.ts'
import type { Quality } from '../sound.ts'
import type { Reason } from '../taste.ts'
import { canCompose } from '../api.ts'
import { changeInWords, HomeLine, openDescribe, Unsaved, UnsavedCard } from './describe.tsx'
import { Bars, Icon } from './icons.tsx'
import { Elsewhere, Finder, Hits, Lately, useFinder } from './find.tsx'
import { Line, Results, hitsBelow } from './line.tsx'
import { Note, SongList, type Row } from './list.tsx'
import { groundOf, isMac, isTouch, keyName, shape } from './look.ts'
import { listsItem, showMenu, songItems, steerItems, type Item } from './menu.tsx'
import { Button, Cover, coversOf, IconButton, Mosaic, PlayButtons } from './parts.tsx'
import { ArtistLine, Companions, names, Portraits, togetherSource } from './people.tsx'
import { PutAway } from './player.tsx'
import { Face, NewSongs, openLeave, openShare, sharedLine } from './share.tsx'
import { beginList, forNew, isSearching, isTyping, wantLine } from './typing.ts'

// MARK: frames

/** Pages remember how far they were scrolled, for coming back. */
const scrolled = new Map<string, number>()
export function Scroll({ children, class: c = '', id, byKeys }: { children: ComponentChildren; class?: string; id?: string; /** Nothing in it can be focused, so it can be itself, to scroll. */ byKeys?: boolean }) {
  const ref = useRef<HTMLDivElement>(null), key = id ?? pageKey.value
  useLayoutEffect(() => { const el = ref.current; if (el) el.scrollTop = scrolled.get(key) ?? 0 }, [key])
  return <div class={`scroll ${c}`} ref={ref} tabIndex={byKeys ? 0 : undefined} onScroll={(e) => scrolled.set(key, e.currentTarget.scrollTop)}>{children}</div>
}

/** Other layouts have the sidebar, and the browser's own button. */
const BackButton = () => shape.value === 'phone' && ['playlist', 'album', 'artist', 'favorites', 'songs', 'albums', 'artists', 'queue', 'settings', 'new', 'describe', 'together'].includes(at.value.page) && <IconButton icon="back" label="Back" class="go-back" onClick={() => (history.length > 1 ? history.back() : open('home'))} />

export function Head({ title, meta, children }: { title: string; meta?: ComponentChildren; children?: ComponentChildren }) {
  return <header class="head">{BackButton()}<div class="head-names"><h1>{title}</h1>{meta && <p class="meta">{meta}</p>}</div>{children && <div class="head-does">{children}</div>}</header>
}
/** The head of a playlist or an album takes the colour of the sleeve's edge. */
export function SleeveHead({ title, by, meta, cover, art, children, more, share, shared, rename, onRename, class: c = '' }: { share?: ComponentChildren; /** Whose it is, or who else has it. */ shared?: string; onRename?: () => void; class?: string; title: string; by?: ComponentChildren; meta: string; cover: string; art: ComponentChildren; children: ComponentChildren; more?: (e: MouseEvent) => void; rename?: { done: (name: string | null) => void } | null }) {
  const g = groundOf(cover)
  return <header class={`sleeve-head ${g.class} ${c}`} style={g.style}>
    {BackButton()}
    <div class="sleeve">{art}</div>
    <div class="sleeve-names">
      {rename ? <input class="rename" value={title} aria-label="Name of the playlist" ref={(i) => { if (i && document.activeElement !== i) { i.focus(); i.select() } }} onBlur={(e) => rename.done(e.currentTarget.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') rename.done(null) }} />
        : <h1 class={title.length > 28 ? 'long' : ''} onClick={onRename}>{title}</h1>}
      {by && <p class="by">{by}</p>}
      <p class="meta">{meta}</p>{shared && <p class="meta shared">{shared}</p>}
      <div class="sleeve-does">{children}{share}{more && <IconButton icon="more" label={`More for ${title}`} class="round" onClick={more} />}</div>
    </div>
  </header>
}
export const toRows = (songs: readonly Song[]): Row[] => songs.map((song, key) => ({ song, key }))
const ids = (songs: readonly Song[]) => songs.map((s) => s.id)

// MARK: home

const settingsButton = () => shape.value === 'phone' && <IconButton icon="settings" label="Settings" onClick={() => open('settings')} />

export function Home() {
  const lib = M.library.value, lists = M.lists.value, phone = shape.value === 'phone', last = M.recentSources.value.find((s) => s.kind === 'playlist' && M.list(s.id)?.songs.length)?.id
  const top = (last ? M.list(last) : undefined) ?? lists.find((l) => l.songs.length), news = useMemo(() => newest(lib.albums).slice(0, 12), [lib])
  const { picks } = M, mixed = picks.value.songs.flatMap((p) => { const song = lib.song(p.id); return song ? [{ song, reason: p.reason }] : [] }), knows = mixed.some((x) => x.reason.kind !== 'detour'), songs = mixed.map((x) => x.song)
  const loved = M.lovedSongs.value, albums = picks.value.albums.flatMap((p) => { const album = lib.album(p.id); return album ? [{ album, reason: p.reason }] : [] })
  void M.steering.value
  useEffect(M.pick)
  // Playlists and albums that were on, without the one that stands on top already.
  const put = M.recentSources.value.filter((s) => s.id !== top?.id), there = new Set(put.map((s) => s.id)), heard = [...put.map((s) => s.id), ...recentAlbums(M.history.value, 12).filter((id) => !there.has(id))].slice(0, 12)
  const tiles = heard.flatMap((id) => { const l = M.list(id), a = lib.album(id); return l ? [<ListTile key={id} list={l} sub="Playlist" />] : a ? [<AlbumTile key={id} album={a} />] : [] })
  return <Scroll class="pad">
    <Head title="Home">{phone && settingsButton()}</Head>
    <PutAway />
    <UnsavedCard />
    {top ? <Hero label={top.id === last ? 'Last played' : 'Start here'} title={top.name} songs={top.songs} source={M.listSource(top)} />
      : <section class="first"><h2 class="big">Make your first playlist</h2><p>Give it a name, then type the songs you want in it.</p><div class="buttons"><Button main icon="plus" onClick={() => beginList()}>New playlist</Button><Button icon="shuffle" onClick={() => M.shuffle({ kind: 'songs', id: '', title: 'all songs' }, ids(lib.songs))}>Shuffle all</Button>{canCompose.value && <Button icon="write" onClick={() => openDescribe()}>Describe one</Button>}</div></section>}
    <HomeLine />
    {songs.length > 0 && <Shelf title="Picked for today" under={knows ? 'From what you play, love and collect' : 'Play a few songs, and these will fit you better'} plays={M.plays(M.mix)} play={() => M.playOrPause(M.mix, ids(songs))}>
      <Rail songs label="Picked for today">{mixed.map(({ song, reason }, i) => <SmallSong key={song.id} song={song} note={said(reason, knows)} play={() => M.put(M.mix, ids(songs), i)} />)}</Rail></Shelf>}
    {tiles.length > 0 && <Shelf title="Played lately"><Rail label="Played lately">{tiles}</Rail></Shelf>}
    {loved.length > 0 && <Shelf title="Favorites" all="favorites" plays={M.plays(M.favorites)} play={() => M.playOrPause(M.favorites, ids(loved))}><Rail songs label="Favorites">{loved.slice(0, 12).map((s, i) => <SmallSong key={s.id} song={s} play={() => M.put(M.favorites, ids(loved), i)} />)}</Rail></Shelf>}
    {albums.length > 2 && <Shelf title="Hardly played yet" under={knows ? 'The ones closest to what you like first' : undefined}><Rail label="Hardly played yet">{albums.map(({ album, reason }) => <AlbumTile key={album.id} album={album} note={said(reason, knows)} />)}</Rail></Shelf>}
    {news.length > 0 && <Shelf title="New in your library" all="albums"><Rail label="New in your library">{news.map((a) => <AlbumTile key={a.id} album={a} />)}</Rail></Shelf>}
  </Scroll>
}
/** Why something was picked. If it's the artist, the name stands right beside it and says enough. */
function said(r: Reason, knows: boolean): string | undefined {
  switch (r.kind) {
    case 'genre': return `You like ${r.name}`
    case 'sound': return `Sounds like “${r.name}”`
    case 'company': return 'Goes with your playlists'
    case 'again': return 'One you know'
    case 'fresh': return 'New here'
    case 'detour': return knows ? 'For a change' : undefined
  }
}
function Hero({ label, title, songs, source }: { label: ComponentChildren; title: string; songs: readonly string[]; source: Parameters<typeof M.put>[0] }) {
  const covers = coversOf(songs, 4), g = groundOf(covers[0] ?? ''), on = M.isOn(source.kind, source.id), plays = M.plays(source)
  return <section class={`hero ${g.class}`} style={g.style}>
    <a class="hero-art" href={href(source.kind as Page, source.id)} tabIndex={-1} aria-hidden="true">{(covers.length === 4 ? covers : covers.slice(0, 1)).map((c) => <Cover key={c} id={c} size={480} eager />)}</a>
    <div class="hero-names"><p>{on ? 'On now' : label}</p><h2 class="big"><a href={href(source.kind as Page, source.id)}>{title}</a></h2><p class="meta">{sum(M.songsOf({ songs }))}</p></div>
    <button type="button" class="disc" aria-label={plays ? 'Pause' : `Play ${title}`} onClick={() => M.playOrPause(source, songs)}><Icon name={plays ? 'pause' : 'play'} /></button>
  </section>
}
const Shelf = ({ title, all, under, play, plays, children }: { title: string; all?: Page; under?: string; play?: () => void; plays?: boolean; children: ComponentChildren }) => <section class="shelf">
  <header><div><h2>{all ? <a href={href(all)}>{title}<Icon name="right" /></a> : title}</h2>{under && <p>{under}</p>}</div>{play && <button type="button" class="disc" aria-label={plays ? 'Pause' : `Play ${title}`} onClick={play}><Icon name={plays ? 'pause' : 'play'} /></button>}</header>{children}</section>
/** A row that goes on past the edge. A finger or a trackpad pushes it, and a mouse gets buttons. */
function Rail({ songs, label, children }: { songs?: boolean; label: string; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null), [ends, set] = useState({ start: true, end: true })
  const look = () => { const e = ref.current; if (e) { const start = e.scrollLeft < 8, end = e.scrollLeft + e.clientWidth > e.scrollWidth - 8; set((o) => (o.start === start && o.end === end ? o : { start, end })) } }
  useLayoutEffect(() => { look(); const o = new ResizeObserver(look); o.observe(ref.current!); return () => o.disconnect() }, [children])
  const push = (d: number) => ref.current?.scrollBy({ left: d * (ref.current.clientWidth - 80), behavior: 'smooth' })
  // Everything in it can be reached with the keyboard, so the buttons are for the pointer only.
  return <div class="rail"><div class={songs ? 'rail-row rail-songs' : 'rail-row'} ref={ref} role="group" aria-label={label} onScroll={look}>{children}</div>
    {!ends.start && <button type="button" class="push back" tabIndex={-1} aria-hidden="true" onClick={() => push(-1)}><Icon name="back" /></button>}{!ends.end && <button type="button" class="push" tabIndex={-1} aria-hidden="true" onClick={() => push(1)}><Icon name="right" /></button>}</div>
}

function Tile({ to, title, sub, note, art, play, now, menu }: { to: string; title: string; sub: string; note?: string; art: ComponentChildren; play?: () => void; now?: boolean; menu?: () => Item[] }) {
  return <div class={now ? 'tile now' : 'tile'} onContextMenu={menu && ((e) => showMenu(title, menu(), e))}><a href={to}>{art}<span class="tile-title">{now && <Bars still={!M.player.playing.value} />}<span>{title}</span></span><span class="tile-sub">{sub}</span>{note && <span class="tile-sub">{note}</span>}</a>{play && <button type="button" class="disc" aria-label={`Play ${title}`} onClick={play}><Icon name="play" /></button>}</div>
}
const ListTile = ({ list: l, sub }: { list: M.List; sub?: string }) => <Tile to={href('playlist', l.id)} title={l.name} sub={sub ?? count(l.songs.length, 'song')} art={<Mosaic songs={l.songs} name={l.name} />} play={() => M.put(M.listSource(l), l.songs)} now={M.isOn('playlist', l.id)} menu={() => listItems(l)} />
export const AlbumTile = ({ album: a, year, note }: { album: Album; year?: boolean; note?: string }) => <Tile to={href('album', a.id)} title={a.name} sub={year ? String(a.year || '') : a.artist} note={note} art={<Cover id={a.cover} name={a.name} size={480} />} play={() => M.put(M.albumSource(a), ids(a.songs))} now={M.isOn('album', a.id)}
  menu={() => [{ label: 'Play', act: () => M.put(M.albumSource(a), ids(a.songs)) }, ...songItems(a.songs).filter((i) => i.label !== 'Play now'), ...albumArtists(a)]} />
const SmallSong = ({ song: s, note, play }: { song: Song; note?: string; play?: () => void }) => <button type="button" class={M.isNow(s.id) ? 'small-song now' : 'small-song'} onClick={play ?? (() => M.playNow(s.id))} onContextMenu={(e) => showMenu(s.title, songItems([s]), e)}><Cover id={M.library.value.coverOf(s)} /><span class="names"><span class="title">{M.isNow(s.id) && <Bars still={!M.player.playing.value} />}<span>{s.title}</span></span><span class="artist">{s.artist}{note && ` · ${note}`}</span></span></button>

// MARK: playlists

export function Playlists() {
  const lists = M.lists.value, phone = shape.value === 'phone', loved = M.lovedSongs.value
  const played = M.recentSources.value.flatMap((s) => (s.kind === 'playlist' ? M.list(s.id) ?? [] : [])), given = M.theirs.value, all = lists.length + given.length, last = played.slice(0, 4), more = sortedLists(lists.filter((l) => !last.includes(l)), played), row = useRef<HTMLDivElement>(null)
  // What's put on goes to the front, so that's where to look.
  useEffect(() => { row.current?.scrollTo({ left: 0, behavior: 'smooth' }) }, [last[0]?.id])
  return <Scroll class="pad"><Head title="Playlists" meta={phone ? undefined : count(all, 'playlist')}>{phone ? <><IconButton icon="plus" label="New playlist" onClick={(e) => (canCompose.value ? showMenu('New playlist', [{ label: 'New playlist', act: () => beginList() }, { label: 'Describe a playlist', act: () => openDescribe() }], e) : beginList())} />{settingsButton()}</> : <>{canCompose.value && <Button icon="write" onClick={() => openDescribe()}>Describe a playlist</Button>}<Button icon="plus" onClick={() => beginList()}>New playlist</Button></>}</Head>
    <Unsaved saves />
    {last.length > 0 && <section class="shelf lately"><header><h2>Played lately</h2></header><div class="played" ref={row}>{last.map((l) => <PlayedRow key={l.id} list={l} />)}</div></section>}
    <div class="loved-card">{loved.length ? <Hero label={<><Icon name="loved" />Every song with a heart</>} title="Favorites" songs={ids(loved)} source={M.favorites} />
      : <a class="no-loved" href={href('favorites')}><Icon name="heart" /><span><b>Favorites</b>Songs you give a heart are in here.</span></a>}</div>
    {given.length > 0 && <section class="shelf"><header><h2>Shared with you</h2></header><div class="played given">{given.map((l) => <PlayedRow key={l.id} list={l} given />)}</div></section>}
    {lists.length ? more.length > 0 && <section class="shelf"><header><h2>{last.length ? 'More playlists' : 'Your playlists'}</h2>{more.length > 1 && <Sort value={listSort.value} options={[['name', 'Name'], ['played', 'Last played'], ['changed', 'Last changed']]} onPick={(v) => { listSort.value = v; remember('listSort', v) }} />}</header>
      <div class="tiles">{more.map((l) => <ListTile key={l.id} list={l} />)}</div></section> : <Note>{given.length ? 'None of your own yet.' : 'No playlists yet.'} Name one, then type the songs you want in it.</Note>}</Scroll>
}
/** Opens the playlist. The button at its end plays it. */
function PlayedRow({ list: l, given }: { list: M.List; given?: boolean }) {
  const on = M.isOn('playlist', l.id), plays = on && M.player.playing.value
  return <div class={on ? 'played-row now' : 'played-row'} onContextMenu={(e) => showMenu(l.name, listItems(l), e)}><a href={href('playlist', l.id)}>{l.from ? <span class="with-face"><Mosaic songs={l.songs} name={l.name} size={160} /><Face of={l.from.owner} small /></span> : <Mosaic songs={l.songs} name={l.name} size={160} />}<span class="names"><span class="title">{on && <Bars still={!plays} />}<span>{l.name}</span></span><span class="artist">{given && l.from ? <>From {l.from.owner.name}{l.from.fresh.length ? <> · <NewSongs n={l.from.fresh.length} /></> : l.from.role === 'listen' ? ' · listen only' : ''}</> : sum(M.songsOf(l))}</span></span></a>
    <button type="button" class="disc" disabled={!l.songs.length} aria-label={`${plays ? 'Pause' : 'Play'} ${l.name}`} onClick={() => (on ? M.toggle() : M.put(M.listSource(l), l.songs))}><Icon name={plays ? 'pause' : 'play'} /></button></div>
}
type ListSort = 'name' | 'played' | 'changed'
const listSort = signal<ListSort>(recall('listSort', 'name'))
function sortedLists(all: readonly M.List[], played: readonly M.List[]): M.List[] {
  const named = [...all].sort((a, b) => byName(a.name, b.name))
  // What the server doesn't know yet is the newest.
  const time = (l: M.List) => (M.isWaiting(l) ? Infinity : Date.parse(l.server?.changed ?? '') || 0), at = (l: M.List) => { const i = played.findIndex((x) => x.id === l.id); return i < 0 ? Infinity : i }
  const by = (f: (l: M.List) => number) => named.sort((a, b) => { const x = f(a), y = f(b); return x === y ? 0 : x - y })
  return listSort.value === 'changed' ? by((l) => -time(l)) : listSort.value === 'played' ? by(at) : named
}
/** Every song with a heart, the last one given on top. */
export function Favorites() {
  const songs = M.lovedSongs.value, all = ids(songs), { rows, line } = useList(songs, 'Favorites'), place = (p: ReadonlySet<number>) => [...p].map((i) => rows[i]!.song.id)
  return <Scroll>
    <SleeveHead title="Favorites" meta={songs.length ? sum(songs) : 'Nothing here yet'} cover={coversOf(all, 1)[0] ?? ''} art={<Mosaic songs={all} name="Favorites" />}
      more={songs.length ? (e) => showMenu('Favorites', [{ label: 'Play next', act: () => M.playNext(all) }, { label: 'Add to queue', act: () => M.addToQueue(all) }, listsItem(all)], e) : undefined}>
      <PlayButtons empty={!songs.length} plays={M.plays(M.favorites)} play={() => M.playOrPause(M.favorites, all)} mix={() => M.shuffle(M.favorites, all)} />
    </SleeveHead>
    <div class="body">{line}{songs.length ? <SongList rows={rows} label="Favorites" albums onOpen={(i) => M.put(M.favorites, all, rows[i]!.key)} remove={(p) => M.love(place(p), false)} removes="Remove from Favorites" /> : <Note>Give a song a heart and it stands here.{shape.value === 'phone' ? '' : ' L does it for the one that plays.'}</Note>}</div>
  </Scroll>
}

const renaming = signal('')
export function listItems(l: M.List): Item[] {
  const s = M.listSource(l), none = !l.songs.length
  return [
    { label: 'Play', off: none, act: () => M.put(s, l.songs) }, { label: 'Shuffle', off: none, act: () => M.shuffle(s, l.songs) }, { label: 'Play next', off: none, act: () => M.playNext(l.songs) }, { label: 'Add to queue', off: none, act: () => M.addToQueue(l.songs) },
    ...(M.canShare(l) ? [{ label: M.sharedWith(l.id).length ? 'Sharing' : 'Share', line: true, act: () => openShare(l.id) }] : []),
    { label: 'Duplicate', line: true, act: () => open('playlist', M.makeList(`${l.name} copy`, l.songs)) },
    ...(canCompose.value && !none ? [{ label: 'Describe one like this', act: () => openDescribe(`Like ${l.name}, but `) }, ...(l.readOnly ? [] : [{ label: 'Change in words', act: () => changeInWords(l) }])] : []),
    ...(l.from ? [{ label: 'Remove from my playlists', line: true, act: () => openLeave(l.id) }] : []),
    ...(l.readOnly ? [] : [{ label: 'Rename', act: () => { open('playlist', l.id); renaming.value = l.id } }, { label: 'Delete', line: true, act: () => M.deleteList(l.id) }]),
  ]
}

// Navidrome writes there which file a playlist came from. That's no sentence about it.
const sentence = (comment: string) => (/^auto-imported/i.test(comment) ? '' : comment)
export function PlaylistPage({ id }: { id: string }) {
  const l = M.list(id), page = useRef<HTMLDivElement>(null), n = l?.songs.length ?? 0, before = useRef({ id, n })
  const whole = useMemo<Row[]>(() => (l?.songs ?? []).flatMap((s, key) => { const song = M.library.value.song(s); return song ? [{ song, key }] : [] }), [l?.songs, M.library.value]), { rows, words, line: finder } = useRows(whole, l?.name ?? '')
  // The song that was just added is the one above the line, so that's where the page goes.
  useLayoutEffect(() => {
    const b = before.current, s = page.current?.querySelector('.scroll')
    if (s && b.id === id && n > b.n && isTyping.value) s.scrollTop = s.scrollHeight
    before.current = { id, n }
  }, [id, n])
  const split = hitsBelow()
  useLayoutEffect(() => { const s = page.current?.querySelector('.scroll'); if (s && split) s.scrollTop = s.scrollHeight }, [split])
  // What's new stays marked as long as this page is open, though the server has been told that it was seen.
  const news = useRef({ id: '', places: new Set<string>() }), fresh = l?.from?.fresh
  if (news.current.id !== id) news.current = { id, places: new Set() }
  for (const i of fresh ?? []) news.current.places.add(`${i} ${l!.songs[i]}`)
  useEffect(() => { if (fresh?.length) void M.seen(id) }, [id, fresh])
  if (!l) return M.state.value === 'ready' ? <Scroll class="pad"><Head title="This playlist is gone" meta="It was deleted, or isn't shared with you any longer." /></Scroll> : null
  const source = M.listSource(l), covers = coversOf(l.songs, 4), place = (p: ReadonlySet<number>) => new Set([...p].map((i) => rows[i]!.key))
  // The place it was put on from, unless the playlist was changed since.
  const c = M.isOn('playlist', id) ? M.queue.value.current! : null, now = !c || c.added ? -1 : l.songs[c.order] === c.song ? c.order : l.songs.indexOf(c.song)
  const to = (i: number) => rows[i]?.key ?? l.songs.length, can = !l.readOnly, adds = M.canAdd(l), who = M.addedBy(l), by = new Set(who?.map((p) => p?.user)).size > 1 ? who : null, line = sharedLine(l)
  return <div class="writing" ref={page}>
    <Scroll>
      <SleeveHead title={l.name} by={sentence(l.comment)} shared={line} meta={sum(M.songsOf(l)) + (l.readOnly && !l.from ? " · Can't be changed here" : '')} cover={covers[0] ?? ''} art={<Mosaic songs={l.songs} name={l.name} />} more={(e) => showMenu(l.name, listItems(l), e)} share={(l.from || M.canShare(l)) && <IconButton icon="people" label={l.from ? `Shared by ${l.from.owner.name}` : M.sharedWith(l.id).length ? 'Sharing' : 'Share'} class="round" onClick={() => openShare(l.id)} />}
        rename={renaming.value === id ? { done: (name) => { renaming.value = ''; if (name) M.renameList(id, name) } } : null}>
        <PlayButtons empty={!whole.length} plays={M.plays(source)} play={() => M.playOrPause(source, l.songs)} mix={() => M.shuffle(source, l.songs)} />
      </SleeveHead>
      <div class="body">
        {finder}
        {!whole.length && <Note>Empty. Songs you add stand here, in the order you add them.</Note>}
        <SongList rows={rows} label={`Songs in ${l.name}`} numbers="place" numberOf={(r) => r.key + 1} albums onOpen={(i) => M.put(source, l.songs, rows[i]!.key)} nowKey={now}
          {...(by ? { by: (r: Row) => by[r.key] } : {})} {...(who ? { isNew: (r: Row) => news.current.places.has(`${r.key} ${r.song.id}`) } : {})}
          {...(l.from?.by.some((_, i) => M.isMineIn(l, i)) ? { remove: (p: ReadonlySet<number>) => M.removeFromList(id, place(p)) } : {})}
          {...(can ? { remove: (p: ReadonlySet<number>) => M.removeFromList(id, place(p)) } : {})}
          {...(can && !words ? { move: (p: ReadonlySet<number>, i: number) => M.moveInList(id, place(p), to(i)) } : {})}
          zone={{ id: `list ${id}`, takes: (d) => !words && (can || (adds && d.from !== `list ${id}`)), drop: (d, i) => (d.from === `list ${id}` ? M.moveInList(id, new Set(d.keys), to(i)) : M.addToList(id, d.songs, to(i))) }} />
      </div>
      {adds && <Line prompt={l.from ? `Add a song, and ${l.from.owner.name} gets it too` : 'Add a song'} more={can && canCompose.value && rows.length ? { icon: 'write', label: 'Change in words', act: () => changeInWords(l) } : undefined} />}
      {adds && !isTouch.value && !split && <p class="hint">{isTyping.value ? <>Return adds the song and you keep typing. {keyName.mod}Return plays it next, {keyName.shift}Return queues it.</> : <>Press / to type here.</>}</p>}
    </Scroll>
    {split && <Scroll class="below" id="hits"><Results /></Scroll>}
  </div>
}

export function NewList() {
  const [name, set] = useState(''), songs = forNew.value
  const make = () => { const n = name.trim(); if (!n) return; const id = M.makeList(n, songs); forNew.value = []; M.say(songs.length ? `Made with ${count(songs.length, 'song')}` : 'Now type a song'); wantLine(); replace('playlist', id) }
  return <Scroll class="pad"><form class="naming" onSubmit={(e) => { e.preventDefault(); make() }}>
    <input value={name} onInput={(e) => set(e.currentTarget.value)} placeholder="Name this playlist" aria-label="Name this playlist" ref={(i) => { if (i && !i.dataset.f) { i.dataset.f = '1'; i.focus() } }} autocomplete="off" onKeyDown={(e) => { if (e.key === 'Escape') history.back() }} />
    <p class="meta">{songs.length ? `${count(songs.length, 'song')} will be in it.` : 'Then you type the songs you want in it.'}</p>
    <div class="buttons"><Button main disabled={!name.trim()} onClick={make}>Make playlist</Button><Button onClick={() => history.back()}>Cancel</Button></div>
    {canCompose.value && !songs.length && <button type="button" class="text-button or" onClick={() => openDescribe(name)}>Or describe it</button>}
  </form></Scroll>
}

/** The rows of a list, and the line that finds in it. A short list has none: it's all in sight. */
function useRows(whole: readonly Row[], name: string, always = false): { rows: readonly Row[]; words: string; line: ComponentChildren } {
  const words = useFinder().trim(), rows = useMemo(() => { if (!words) return whole; const hit = new Set(M.library.value.findSongs(words)); return whole.filter((r) => hit.has(r.song)) }, [whole, words])
  const finds = always || whole.length >= 12 || !!words
  return { rows, words: finds ? words : '', line: finds && <><Finder prompt={`Find in ${name}`} />{words && !always && (rows.length ? <p class="meta found-sum" role="status">{rows.length} of {count(whole.length, 'song')}</p> : <Elsewhere isEmpty in={name} />)}</> }
}
function useList(songs: readonly Song[], name: string, always = false) { return useRows(useMemo(() => toRows(songs), [songs]), name, always) }

// MARK: queue

const queueRows = (l: readonly Entry[]): Row[] => l.flatMap((e) => { const song = M.library.value.song(e.song); return song ? [{ song, key: e.key }] : [] })
/** What plays next. Songs can be moved within the queue, and between it and the rest. */
export function QueueLists({ small, line }: { small?: boolean; line?: ComponentChildren }) {
  const q = M.queue.value, added = useMemo(() => queueRows(q.added), [q.added, M.library.value]), rest = useMemo(() => queueRows(q.rest), [q.rest, M.library.value])
  const group = (name: 'added' | 'rest', rows: Row[]) => ({
    rows, small, grips: true, label: name === 'added' ? 'Added by you' : `Rest of ${q.source?.title ?? 'the songs'}`, nowKey: -1, onOpen: (i: number) => M.jump(rows[i]!.key),
    remove: (p: ReadonlySet<number>) => M.removeFromQueue([...p].map((i) => rows[i]!.key)), move: (p: ReadonlySet<number>, i: number) => M.moveInQueue([...p].map((x) => rows[x]!.key), name, i),
    items: (p: ReadonlySet<number>) => (name === 'rest' || Math.min(...p) > 0 ? [{ label: 'Move to top', line: true, act: () => M.moveInQueue([...p].map((x) => rows[x]!.key), 'added', 0) }] : []),
    zone: { id: 'queue', takes: () => true, drop: (d: { from: string; keys: readonly number[]; songs: string[] }, i: number) => (d.from === 'queue' ? M.moveInQueue(d.keys, name, i) : M.addToQueue(d.songs, name === 'added' ? i : undefined)) },
  })
  return <>
    <div class="group"><h2>{small ? 'Queue' : 'Added by you'}</h2>{added.length > 0 && <><span class="meta">{count(added.length, 'song')}</span><button type="button" class="text-button" onClick={M.clearQueue}>Clear</button></>}</div>
    {!added.length && <Note>{small ? 'Songs you play next or queue come first. Then the rest.' : 'Nothing yet. Play next puts a song at the top, Add to queue at the end.'}</Note>}
    <SongList {...group('added', added)} />
    {line}
    {rest.length > 0 && <><div class="group"><h2>Rest of {q.source?.title}</h2><span class="meta">{count(rest.length, 'song')}</span></div><SongList {...group('rest', rest)} /></>}
  </>
}
export function QueuePage() {
  const q = M.queue.value, s = M.song.value, split = hitsBelow(), all = queueRows(upcoming(q)).map((r) => r.song)
  return <div class="writing">
    <Scroll class="pad">
      <Head title="Queue" meta={s ? (all.length ? `${count(all.length, 'song')} to come${shape.value === 'phone' ? '' : ` · ${length(all.reduce((n, x) => n + x.seconds, 0))}`}` : 'Nothing after this song') : 'Nothing is on'}><Button disabled={!s} onClick={() => beginList([q.current!, ...q.added].map((e) => e.song))}>Save as playlist</Button></Head>
      {s && <><div class="group"><h2>Playing</h2></div><SongList rows={[{ song: s, key: q.current!.key }]} label="Playing" nowKey={q.current!.key} albums onOpen={M.toggle} /></>}
      <QueueLists line={<Line prompt="Add a song to the queue" />} />
    </Scroll>
    {split && <Scroll class="below" id="hits"><Results /></Scroll>}
  </div>
}

// MARK: library

/** The library on a phone: what's in it as a set list, large and with its numbers, and under that the sleeves that came last. */
export function LibraryFront() {
  const lib = M.library.value, news = useMemo(() => newest(lib.albums).slice(0, 13), [lib]), first = news[0]
  const lines: [Page, string, number][] = [['songs', 'Songs', lib.songs.length], ['albums', 'Albums', lib.albums.length], ['artists', 'Artists', lib.artists.filter(isListed).length]]
  return <Scroll class="pad"><Head title="Library">{settingsButton()}</Head>
    <nav class="set" aria-label="Library">{lines.map(([p, name, n]) => <a key={p} href={href(p)}><span>{name}</span><small>{n.toLocaleString('en')}</small></a>)}</nav>
    {first && <Shelf title="New in your library"><Latest album={first} /><div class="tiles">{news.slice(1).map((a) => <AlbumTile key={a.id} album={a} />)}</div></Shelf>}</Scroll>
}
/** The album that came last, in the colour of its sleeve. */
function Latest({ album: a }: { album: Album }) {
  const g = groundOf(a.cover)
  return <a class={`latest ${g.class}`} style={g.style} href={href('album', a.id)}><Cover id={a.cover} name={a.name} size={480} eager /><span class="latest-names">{a.created && <small>Added {day(a.created)}</small>}<b class="big">{a.name}</b><span>{a.artist}</span></span></a>
}
/** A phone has less room beside the title, so what belongs to the list goes under it. */
function LibraryHead({ title, meta, children }: { title: string; meta: string; children?: ComponentChildren }) {
  const phone = shape.value === 'phone'
  return <><Head title={title} meta={phone ? undefined : meta}>{phone ? undefined : children}</Head>{phone && <div class="under-head"><p class="meta">{meta}</p><div class="head-does">{children}</div></div>}</>
}
function Sort<T extends string>({ value, options, onPick, name: says = 'Sort by' }: { name?: string; value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return <label class="sort"><span class="hidden">{says}</span><select value={value} onChange={(e) => onPick(e.currentTarget.value as T)}>{options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select><Icon name="down" /></label>
}
/** Letters to jump to, for lists that are sorted by name. */
function Letters({ names, row }: { names: readonly string[]; row: () => number }) {
  const first = useMemo(() => { const m = new Map<string, number>(); names.forEach((n, i) => { const c = n.normalize('NFKD').charAt(0).toUpperCase(), l = c >= 'A' && c <= 'Z' ? c : '#'; if (!m.has(l)) m.set(l, i) }); return m }, [names])
  const go = (l: string) => { const s = document.querySelector<HTMLElement>('.page .scroll'), list = s?.querySelector<HTMLElement>('.songs'), i = first.get(l); if (s && list && i !== undefined) s.scrollTop += list.getBoundingClientRect().top - s.getBoundingClientRect().top + i * row() - 8 }
  const [on, set] = useState(0), all = [...first.keys()], to = (i: number) => { i = Math.max(0, Math.min(all.length - 1, i)); set(i); go(all[i]!) }
  const slide = (e: PointerEvent) => { const r = (e.currentTarget as Element).getBoundingClientRect(); to(Math.floor(((e.clientY - r.top) / r.height) * all.length)) }
  const key = (e: KeyboardEvent) => {
    const i = { ArrowDown: on + 1, ArrowRight: on + 1, ArrowUp: on - 1, ArrowLeft: on - 1, Home: 0, End: all.length - 1 }[e.key] ?? all.indexOf(e.key.toUpperCase())
    if (i >= 0 && !e.metaKey && !e.ctrlKey) { to(i); e.preventDefault(); e.stopPropagation() }
  }
  if (names.length < 60) return null
  // One control instead of 26 small ones: a finger slides along it, the keyboard types a letter.
  return <div class="letters" role="slider" tabIndex={0} aria-label="Jump to a letter" aria-orientation="vertical" aria-valuemin={1} aria-valuemax={all.length} aria-valuenow={on + 1} aria-valuetext={all[on]} onKeyDown={key}
    onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); slide(e) }} onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) slide(e) }}>{all.map((l) => <span key={l} aria-hidden="true">{l}</span>)}</div>
}

type SongSort = 'title' | 'artist' | 'new'
const songSort = signal<SongSort>('title')
export function Songs() {
  const lib = M.library.value, sort = songSort.value
  const songs = useMemo(() => (sort === 'title' ? lib.songs : sort === 'artist' ? lib.albums.flatMap((a) => a.songs) : newest(lib.albums).flatMap((a) => a.songs)), [lib, sort])
  const { rows, words, line } = useList(songs, 'Songs', true), shown = rows.map((r) => r.song), names = useMemo(() => (words || sort === 'new' ? [] : songs.map((s) => (sort === 'title' ? s.title : lib.album(s.albumId)?.artist ?? s.artist))), [songs, !words])
  return <><Scroll class={names.length >= 60 ? 'pad lettered' : 'pad'}>
    <LibraryHead title="Songs" meta={words ? `${rows.length.toLocaleString('en')} of ${count(songs.length, 'song')}` : sum(songs)}><Sort value={sort} options={[['title', 'Title'], ['artist', 'Artist'], ['new', 'Newest']]} onPick={(v) => { songSort.value = v }} /><Button icon="shuffle" onClick={() => M.shuffle({ kind: 'songs', id: '', title: 'all songs' }, ids(lib.once(shown)))} disabled={!rows.length}>Shuffle</Button></LibraryHead>{line}
    <SongList rows={rows} label="All songs" albums onOpen={(i) => M.playNow(rows[i]!.song.id)} />
    {words && <Elsewhere isEmpty={!rows.length} in="Songs" />}
  </Scroll><Letters names={names} row={() => document.querySelector<HTMLElement>('.page .row')?.offsetHeight ?? 54} /></>
}

type AlbumSort = 'artist' | 'name' | 'year' | 'new'
const albumSort = signal<AlbumSort>('artist')
export function Albums() {
  const lib = M.library.value, sort = albumSort.value
  const albums = useMemo(() => (sort === 'artist' ? lib.albums : sort === 'new' ? newest(lib.albums) : [...lib.albums].sort((a, b) => (sort === 'name' ? byName(a.name, b.name) : b.year - a.year))), [lib, sort])
  const words = useFinder().trim(), shown = useMemo(() => (words ? (() => { const hit = new Set(lib.find(words).albums); return albums.filter((a) => hit.has(a)) })() : albums), [albums, words])
  return <Scroll class="pad"><LibraryHead title="Albums" meta={words ? `${shown.length.toLocaleString('en')} of ${count(albums.length, 'album')}` : count(albums.length, 'album')}><Sort value={sort} options={[['artist', 'Artist'], ['name', 'Title'], ['year', 'Year'], ['new', 'Newest']]} onPick={(v) => { albumSort.value = v }} /></LibraryHead><Finder prompt="Find in Albums" />
    <div class="tiles">{shown.map((a) => <AlbumTile key={a.id} album={a} />)}</div>{words && <Elsewhere isEmpty={!shown.length} in="Albums" />}</Scroll>
}
const showsEveryone = signal(recall('everyArtist', false))
/** Who has an album, or is on a few songs. The line looks through everybody, whoever the list shows. */
export function Artists() {
  const lib = M.library.value, all = lib.artists, words = useFinder().trim(), own = useMemo(() => all.filter(isListed), [all])
  const hits = useMemo(() => (!words ? [] : all.map((a, i) => ({ a, i, n: fit(a.name, words) })).filter((x) => x.n).sort((x, y) => y.n - x.n || y.a.songs - x.a.songs || x.i - y.i).map((x) => x.a)), [all, words])
  const shown = words ? hits.filter(isListed) : showsEveryone.value ? all : own, rest = hits.filter((a) => !isListed(a))
  return <Scroll class="pad"><LibraryHead title="Artists" meta={words ? `${hits.length.toLocaleString('en')} of ${count(all.length, 'artist')}` : count(shown.length, 'artist')}>{own.length < all.length && <Sort value={showsEveryone.value ? 'all' : 'own'} options={[['own', 'With records'], ['all', 'Everyone']]} onPick={(v) => { showsEveryone.value = v === 'all'; remember('everyArtist', v === 'all') }} name="Show" />}</LibraryHead><Finder prompt="Find in Artists" />
    <div class="columns">{shown.map((a) => <ArtistLine key={a.id} artist={a} />)}</div>
    {rest.length > 0 && <section class="shelf"><h2>Everyone else</h2><div class="columns">{rest.map((a) => <ArtistLine key={a.id} artist={a} />)}</div></section>}
    {words && <Elsewhere isEmpty={!hits.length} in="Artists" />}</Scroll>
}
const albumArtists = (a: Album): Item[] => { const p = peopleOf(a), id = a.artistId || a.artist; return [p.length > 1 ? { label: 'Go to artist', line: true, items: p.map((x) => ({ label: x.name, act: () => open('artist', x.id) })) } : { label: 'Go to artist', line: true, act: () => open('artist', p[0]?.id || id) }] }

export function AlbumPage({ id }: { id: string }) {
  const a = M.library.value.album(id), rows = useMemo(() => toRows(a?.songs ?? []), [a])
  if (!a) return M.state.value === 'ready' ? <Scroll class="pad"><Head title="This album isn't in your library" /></Scroll> : null
  const source = M.albumSource(a), all = ids(a.songs)
  return <Scroll>
    <SleeveHead title={a.name} by={credit(a.artist, peopleOf(a)).map((p, i) => (p.id ? <a key={i} href={href('artist', p.id)}>{p.text}</a> : p.text))} meta={[a.year || '', sum(a.songs)].filter(Boolean).join(' · ')} cover={a.cover} art={<Cover id={a.cover} name={a.name} size={480} eager />}
      more={(e) => showMenu(a.name, [{ label: 'Play next', act: () => M.playNext(all) }, { label: 'Add to queue', act: () => M.addToQueue(all) }, listsItem(all), ...albumArtists(a)], e)}>
      <PlayButtons empty={!all.length} plays={M.plays(source)} play={() => M.playOrPause(source, all)} mix={() => M.shuffle(source, all)} />
    </SleeveHead>
    <div class="body"><SongList rows={rows} label={`Songs on ${a.name}`} numbers="track" covers={false} besides={peopleOf(a).map((p) => p.id)} onOpen={(i) => M.put(source, all, i)} /></div>
  </Scroll>
}
const Part = ({ title, n, children }: { title: string; n?: number; children: ComponentChildren }) => <section class="shelf"><h2>{title}{n !== undefined && <small>{n.toLocaleString('en')}</small>}</h2>{children}</section>
/** Everything somebody is on: their own albums, songs on those of others, and what they only produced. Each song once. */
export function ArtistPage({ id }: { id: string }) {
  const lib = M.library.value, a = lib.artist(id), s = useMemo(() => (a ? lib.shelves(a) : { albums: [], own: [], elsewhere: [], made: [] }), [a]), besides = useMemo(() => [id], [id])
  const made = !s.own.length && !s.elsewhere.length, songs = made ? s.made : [...s.own, ...s.elsewhere], own = useMemo(() => toRows(s.own), [s]), elsewhere = useMemo(() => toRows(s.elsewhere), [s]), produced = useMemo(() => toRows(s.made), [s])
  if (!a) return M.state.value === 'ready' ? <Scroll class="pad"><Head title="This artist isn't in your library" /></Scroll> : null
  const source = { kind: 'artist', id: a.id, title: a.name } as const, all = ids(songs)
  return <Scroll class="pad"><Head title={a.name} meta={[made && 'Produced', s.albums.length && count(s.albums.length, 'album'), sum(songs)].filter(Boolean).join(' · ')}><PlayButtons empty={!songs.length} plays={M.plays(source)} play={() => M.playOrPause(source, all)} mix={() => M.shuffle(source, all)} /><IconButton icon="more" label={`Suggest ${a.name} more or less`} onClick={(e) => showMenu('Suggest', steerItems([], a), e)} /></Head>
    <Companions artist={a} />
    {s.albums.length > 0 && <Part title="Albums" n={s.albums.length}><div class="tiles">{s.albums.map((x) => <AlbumTile key={x.id} album={x} year />)}</div></Part>}
    {own.length > 0 && <Part title="Songs" n={own.length}><SongList rows={own} label={`Songs by ${a.name}`} albums besides={besides} onOpen={(i) => M.put(source, all, i)} /></Part>}
    {elsewhere.length > 0 && <Part title={s.albums.length ? 'On other records' : 'Songs'} n={elsewhere.length}><SongList rows={elsewhere} label={`${a.name} on other records`} albums besides={besides} onOpen={(i) => M.put(source, all, own.length + i)} /></Part>}
    {produced.length > 0 && <Part title={made ? 'Songs' : 'Produced for others'} n={produced.length}><SongList rows={produced} label={`Produced by ${a.name}`} albums onOpen={(i) => M.put(source, ids(s.made), i)} /></Part>}</Scroll>
}
/** Every song two or more artists are on together. */
export function TogetherPage({ id }: { id: string }) {
  const lib = M.library.value, people = useMemo(() => id.split(',').flatMap((x) => lib.artist(x) ?? []), [lib, id]), besides = useMemo(() => people.map((p) => p.id), [people]), songs = useMemo(() => lib.together(besides), [besides]), rows = useMemo(() => toRows(songs), [songs])
  const more = useMemo(() => { const n = new Map<string, number>(); for (const s of songs) for (const p of peopleOf(s)) if (!besides.includes(p.id)) n.set(p.id, (n.get(p.id) ?? 0) + 1); return [...n].flatMap(([x, n]) => { const artist = lib.artist(x); return artist && n > 1 ? [{ artist, n }] : [] }).sort((a, b) => b.n - a.n || byName(a.artist.name, b.artist.name)) }, [songs])
  if (!songs.length) return M.state.value === 'ready' ? <Scroll class="pad"><Head title="Nothing together" meta="There's no song in your library with all of them on it." /></Scroll> : null
  const source = togetherSource(people), all = ids(songs), title = names(people.map((p) => p.name))
  return <Scroll class="pad"><div class="together"><Portraits artists={people} size={480} /><Head title={title} meta={`${count(songs.length, 'song')} together · ${length(songs.reduce((n, s) => n + s.seconds, 0))}`}><PlayButtons empty={false} plays={M.plays(source)} play={() => M.playOrPause(source, all)} mix={() => M.shuffle(source, all)} /><IconButton icon="more" label={`More for ${title}`} onClick={(e) => showMenu(title, [{ label: 'Play next', act: () => M.playNext(all) }, { label: 'Add to queue', act: () => M.addToQueue(all) }, listsItem(all)], e)} /></Head></div>
    <SongList rows={rows} label={`Songs by ${title}`} albums besides={besides} onOpen={(i) => M.put(source, all, i)} />
    <Part title="Each alone"><div class="columns">{people.map((a) => <ArtistLine key={a.id} artist={a} />)}</div></Part>
    {more.length > 0 && <Part title={people.length === 2 ? 'With a third' : 'With one more'}><div class="columns">{more.map(({ artist, n }) => <ArtistLine key={artist.id} artist={artist} says={`${count(n, 'song')} with ${people.length === 2 ? 'both' : 'all of them'}`} to={href('together', [...besides, artist.id].join(','))} />)}</div></Part>}</Scroll>
}

// MARK: search

export function Search() {
  return <div class="writing searching"><div class="pad search-top"><Head title="Search" /><Line prompt="Songs, artists, albums, playlists" search /></div>
    <Scroll class="pad" id="search" byKeys={isSearching.value}>
      {isSearching.value ? <Hits />
        : <><Note>{shape.value === 'phone' ? 'A tap plays a song, and your queue goes on afterwards. Everything else opens.' : <>Return plays a song, and your queue goes on afterwards. {keyName.mod}Return plays it next, {keyName.shift}Return adds it to the queue. Artists, albums and playlists open.</>}</Note>
          <Lately />
          {M.songsLately.value.length > 0 && <Shelf title="Songs you played lately"><div class="columns">{M.songsLately.value.slice(0, 12).flatMap((id) => { const s = M.library.value.song(id); return s ? [<SmallSong key={id} song={s} />] : [] })}</div></Shelf>}</>}
    </Scroll></div>
}

// MARK: settings

export function Settings() {
  const lib = M.library.value, keys: [string, string][] = [
    ['Space', 'Play or pause'], ['/', 'Type into the line of this page, or search'], [`${keyName.mod}K`, 'Search'], [`${keyName.mod}Z`, 'Take back the last change to a playlist or the queue'], ...(canCompose.value ? [[`${keyName.mod}S`, 'Save a draft to your playlists'] as [string, string]] : []), ['Shift ← →', 'Previous or next song'], ['P', 'Now playing'], ...(canCompose.value ? [['D', 'Describe a playlist'] as [string, string]] : []), ['L', 'Give the song that plays a heart, or take it back'],
    ['↩', 'In the line: what the line is for'], [`${keyName.mod}↩`, 'In the line: play next'], [`${keyName.shift}↩`, 'In the line: add to the queue'], [`${keyName.alt}↩`, 'In the line: play now'], ['↑ ↓', 'Pick a song, with Shift several'], [`${keyName.alt}↑ ↓`, 'In a list: move the song'], [isMac ? '⌫' : 'Del', 'In a list: remove the song'], ['M', "In a list: open the song's menu"], ['Esc', 'Give back one thing at a time'],
  ]
  return <Scroll class="pad settings"><Head title="Settings" />
    <section><h2>Sound</h2><fieldset><legend class="hidden">What to play</legend>{([['original', 'As it is on the server', 'Files this browser can’t play are converted.'], ['opus192', 'Smaller files', 'Opus at 192 kbit/s. Small files stay as they are.'], ['opus96', 'Smallest files', 'Opus at 96 kbit/s, for a slow or costly connection.']] as [Quality, string, string][]).map(([v, name, note]) =>
      <label class="choice" key={v}><input type="radio" name="quality" checked={M.quality.value === v} onChange={() => { M.quality.value = v; M.say('Counts from the next song on') }} /><span><b>{name}</b><small>{note}</small></span></label>)}</fieldset></section>
    <section><h2>Server</h2><dl><dt>Signed in as</dt><dd>{M.user.value}</dd><dt>Library</dt><dd>{count(lib.songs.length, 'song')}, {count(lib.albums.length, 'album')}</dd><dt>State</dt><dd>{M.isOffline.value ? "Can't be reached" : M.waiting.value ? `${count(M.waiting.value, 'playlist')} still to send` : 'Connected'}</dd></dl>
      <p class="meta">needle writes your playlists, hearts, ratings and plays to the server. It changes nothing else there.</p>
      <div class="buttons">{isStraight() ? <a class="button" href="app/">Open Navidrome</a> : <Button onClick={() => void M.leave()}>Sign out</Button>}</div></section>
    {M.never.value.artists.length + M.never.value.songs.length > 0 && <section><h2>Never suggested</h2><ul class="never">
      {[...M.never.value.artists.map((a) => ({ id: a.id, name: a.name, note: 'Artist', back: () => M.steer([], a, 'neutral') })), ...M.never.value.songs.map((s) => ({ id: s.id, name: s.title, note: s.artist, back: () => M.steer([s.id], null, 'neutral') }))].map((x) =>
        <li key={x.id}><span class="names"><b>{x.name}</b><small>{x.note}</small></span><button type="button" class="button" aria-label={`Suggest ${x.name} again`} onClick={x.back}>Suggest again</button></li>)}</ul>
      <p class="meta">Your server keeps these as one star, so they count on all your devices.</p></section>}
    {shape.value !== 'phone' && <section><h2>Keys</h2><dl class="keys">{keys.map(([k, what]) => <Fragment key={k}><dt><kbd>{k}</kbd></dt><dd>{what}</dd></Fragment>)}</dl></section>}
  </Scroll>
}
