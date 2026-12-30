import { signal } from '@preact/signals'
import { Fragment, type ComponentChildren } from 'preact'
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { byName, type Album, type Artist, type Song } from '../library.ts'
import * as M from '../model.ts'
import { upcoming, type Entry } from '../queue.ts'
import { isStraight } from '../rest.ts'
import { at, href, open, pageKey, replace, type Page } from '../route.ts'
import { count, length, sum } from '../say.ts'
import type { Quality } from '../sound.ts'
import { Bars, Icon } from './icons.tsx'
import { Line, Results, hitsBelow } from './line.tsx'
import { Note, SongList, type Row } from './list.tsx'
import { groundOf, isMac, isTouch, keyName, shape } from './look.ts'
import { listsItem, showMenu, type Item } from './menu.tsx'
import { Button, Cover, coversOf, IconButton, Mosaic, PlayButtons } from './parts.tsx'
import { beginList, forNew, found, isSearching, isTyping, searchText, wantLine } from './typing.ts'

// MARK: frames

/** Pages remember how far they were scrolled, for coming back. */
const scrolled = new Map<string, number>()
export function Scroll({ children, class: c = '', id }: { children: ComponentChildren; class?: string; id?: string }) {
  const ref = useRef<HTMLDivElement>(null), key = id ?? pageKey.value
  useLayoutEffect(() => { const el = ref.current; if (el) el.scrollTop = scrolled.get(key) ?? 0 }, [key])
  return <div class={`scroll ${c}`} ref={ref} onScroll={(e) => scrolled.set(key, e.currentTarget.scrollTop)}>{children}</div>
}

/** Other layouts have the sidebar, and the browser's own button. */
const BackButton = () => shape.value === 'phone' && ['playlist', 'album', 'artist', 'settings', 'new'].includes(at.value.page) && <IconButton icon="back" label="Back" class="go-back" onClick={() => (history.length > 1 ? history.back() : open('home'))} />

function Head({ title, meta, children }: { title: string; meta?: ComponentChildren; children?: ComponentChildren }) {
  return <header class="head">{BackButton()}<div class="head-names"><h1>{title}</h1>{meta && <p class="meta">{meta}</p>}</div>{children && <div class="head-does">{children}</div>}</header>
}
/** The head of a playlist or an album takes the colour of the sleeve's edge. */
function SleeveHead({ title, by, meta, cover, art, children, more, rename }: { title: string; by?: ComponentChildren; meta: string; cover: string; art: ComponentChildren; children: ComponentChildren; more: (e: MouseEvent) => void; rename?: { done: (name: string | null) => void } | null }) {
  const g = groundOf(cover)
  return <header class={`sleeve-head ${g.class}`} style={g.style}>
    {BackButton()}
    <div class="sleeve">{art}</div>
    <div class="sleeve-names">
      {rename ? <input class="rename" value={title} aria-label="Name of the playlist" ref={(i) => { if (i && document.activeElement !== i) { i.focus(); i.select() } }} onBlur={(e) => rename.done(e.currentTarget.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') rename.done(null) }} />
        : <h1 class={title.length > 28 ? 'long' : ''}>{title}</h1>}
      {by && <p class="by">{by}</p>}
      <p class="meta">{meta}</p>
      <div class="sleeve-does">{children}<IconButton icon="more" label={`More for ${title}`} class="round" onClick={more} /></div>
    </div>
  </header>
}
const toRows = (songs: readonly Song[]): Row[] => songs.map((song, key) => ({ song, key }))
const ids = (songs: readonly Song[]) => songs.map((s) => s.id)

// MARK: home

const settingsButton = () => shape.value === 'phone' && <IconButton icon="settings" label="Settings" onClick={() => open('settings')} />

export function Home() {
  const lib = M.library.value, lists = M.lists.value, last = M.lately.value.map((h) => h.source).find((s) => (s.kind === 'playlist' ? M.list(s.id)?.songs.length : s.kind === 'album' ? lib.album(s.id) : false))
  const first = last?.kind === 'playlist' ? M.list(last.id) : last ? undefined : lists.find((l) => l.songs.length), album = last?.kind === 'album' ? lib.album(last.id) : undefined
  const heard = M.songsLately.value.flatMap((id) => lib.song(id) ?? []).slice(0, 8), news = useMemo(() => [...lib.albums].sort((a, b) => (a.created < b.created ? 1 : -1)).slice(0, 18), [lib])
  return <Scroll class="pad">
    <Head title="Home">{shape.value === 'phone' && <IconButton icon="plus" label="New playlist" onClick={() => beginList()} />}{settingsButton()}</Head>
    {first ? <Hero label={last ? 'Last played' : 'Start here'} title={first.name} songs={first.songs} source={M.listSource(first)} /> : album ? <Hero label="Last played" title={album.name} songs={ids(album.songs)} source={M.albumSource(album)} />
      : <section class="first"><h2 class="big">Make your first playlist</h2><p>Give it a name, then type the songs you want in it.</p><div class="buttons"><Button main icon="plus" onClick={() => beginList()}>New playlist</Button><Button icon="shuffle" onClick={() => M.shuffle({ kind: 'songs', id: '', title: 'all songs' }, ids(lib.songs))}>Shuffle all</Button></div></section>}
    {lists.length > 1 && <Shelf title="Playlists" all="playlists"><div class="tiles two-lines">{lists.filter((l) => l !== first).map((l) => <ListTile key={l.id} list={l} />)}</div></Shelf>}
    {heard.length > 0 && <Shelf title="Songs you played lately"><div class="columns">{heard.map((s) => <SmallSong key={s.id} song={s} />)}</div></Shelf>}
    <Shelf title="New in your library" all="albums"><div class="tiles two-lines">{news.map((a) => <AlbumTile key={a.id} album={a} />)}</div></Shelf>
  </Scroll>
}
function Hero({ label, title, songs, source }: { label: string; title: string; songs: readonly string[]; source: Parameters<typeof M.put>[0] }) {
  const covers = coversOf(songs, 4), g = groundOf(covers[0] ?? ''), on = M.isOn(source.kind, source.id), plays = on && M.player.playing.value
  return <section class={`hero ${g.class}`} style={g.style}>
    <a class="hero-art" href={href(source.kind as Page, source.id)} tabIndex={-1} aria-hidden="true">{(covers.length === 4 ? covers : covers.slice(0, 1)).map((c) => <Cover key={c} id={c} size={480} eager />)}</a>
    <div class="hero-names"><p>{on ? 'On now' : label}</p><h2 class="big"><a href={href(source.kind as Page, source.id)}>{title}</a></h2><p class="meta">{sum(M.songsOf({ songs }))}</p></div>
    <button type="button" class="disc" aria-label={plays ? 'Pause' : `Play ${title}`} onClick={() => (on ? M.toggle() : M.put(source, songs))}><Icon name={plays ? 'pause' : 'play'} /></button>
  </section>
}
const Shelf = ({ title, all, children }: { title: string; all?: Page; children: ComponentChildren }) => <section class="shelf"><h2>{all ? <a href={href(all)}>{title}<Icon name="right" /></a> : title}</h2>{children}</section>

function Tile({ to, title, sub, art, play, now }: { to: string; title: string; sub: string; art: ComponentChildren; play: () => void; now?: boolean }) {
  return <div class={now ? 'tile now' : 'tile'}><a href={to}>{art}<span class="tile-title">{now && <Bars still={!M.player.playing.value} />}<span>{title}</span></span><span class="tile-sub">{sub}</span></a><button type="button" class="disc" aria-label={`Play ${title}`} onClick={play}><Icon name="play" /></button></div>
}
const ListTile = ({ list: l }: { list: M.List }) => <Tile to={href('playlist', l.id)} title={l.name} sub={count(l.songs.length, 'song')} art={<Mosaic songs={l.songs} name={l.name} />} play={() => M.put(M.listSource(l), l.songs)} now={M.isOn('playlist', l.id)} />
export const AlbumTile = ({ album: a, year }: { album: Album; year?: boolean }) => <Tile to={href('album', a.id)} title={a.name} sub={year ? String(a.year || '') : a.artist} art={<Cover id={a.cover} name={a.name} size={480} />} play={() => M.put(M.albumSource(a), ids(a.songs))} now={M.isOn('album', a.id)} />
const SmallSong = ({ song: s }: { song: Song }) => <button type="button" class={M.isNow(s.id) ? 'small-song now' : 'small-song'} onClick={() => M.playNow(s.id)}><Cover id={M.library.value.coverOf(s)} /><span class="names"><span class="title">{M.isNow(s.id) && <Bars still={!M.player.playing.value} />}<span>{s.title}</span></span><span class="artist">{s.artist}</span></span></button>

// MARK: playlists

export function Playlists() {
  const lists = M.lists.value
  return <Scroll class="pad"><LibraryHead title="Playlists" meta={count(lists.length, 'playlist')}><Button icon="plus" onClick={() => beginList()}>New playlist</Button></LibraryHead>
    {lists.length ? <div class="tiles">{lists.map((l) => <ListTile key={l.id} list={l} />)}</div> : <Note>No playlists yet. Name one, then type the songs you want in it.</Note>}</Scroll>
}

const renaming = signal('')
export function listItems(l: M.List): Item[] {
  const s = M.listSource(l), none = !l.songs.length
  return [
    { label: 'Play', off: none, act: () => M.put(s, l.songs) }, { label: 'Shuffle', off: none, act: () => M.shuffle(s, l.songs) }, { label: 'Play next', off: none, act: () => M.playNext(l.songs) }, { label: 'Add to queue', off: none, act: () => M.addToQueue(l.songs) },
    { label: 'Duplicate', line: true, act: () => open('playlist', M.makeList(`${l.name} copy`, l.songs)) },
    ...(l.readOnly ? [] : [{ label: 'Rename', act: () => { open('playlist', l.id); renaming.value = l.id } }, { label: 'Delete', line: true, act: () => M.deleteList(l.id) }]),
  ]
}

export function PlaylistPage({ id }: { id: string }) {
  const l = M.list(id), page = useRef<HTMLDivElement>(null), n = l?.songs.length ?? 0, before = useRef({ id, n })
  const rows = useMemo<Row[]>(() => (l?.songs ?? []).flatMap((s, key) => { const song = M.library.value.song(s); return song ? [{ song, key }] : [] }), [l?.songs, M.library.value])
  // The song that was just added is the one above the line, so that's where the page goes.
  useLayoutEffect(() => {
    const b = before.current, s = page.current?.querySelector('.scroll')
    if (s && b.id === id && n > b.n && isTyping.value) s.scrollTop = s.scrollHeight
    before.current = { id, n }
  }, [id, n])
  const split = hitsBelow()
  useLayoutEffect(() => { const s = page.current?.querySelector('.scroll'); if (s && split) s.scrollTop = s.scrollHeight }, [split])
  if (!l) return M.state.value === 'ready' ? <Scroll class="pad"><Head title="This playlist is gone" meta="It was deleted, here or on another device." /></Scroll> : null
  const source = M.listSource(l), covers = coversOf(l.songs, 4), place = (p: ReadonlySet<number>) => new Set([...p].map((i) => rows[i]!.key))
  // The place it was put on from, unless the playlist was changed since.
  const c = M.isOn('playlist', id) ? M.queue.value.current! : null, now = !c || c.added ? -1 : l.songs[c.order] === c.song ? c.order : l.songs.indexOf(c.song)
  const to = (i: number) => rows[i]?.key ?? l.songs.length, can = !l.readOnly
  return <div class="writing" ref={page}>
    <Scroll>
      <SleeveHead title={l.name} meta={sum(M.songsOf(l)) + (l.readOnly ? " · Can't be changed here" : '')} cover={covers[0] ?? ''} art={<Mosaic songs={l.songs} name={l.name} />} more={(e) => showMenu(l.name, listItems(l), e)}
        rename={renaming.value === id ? { done: (name) => { renaming.value = ''; if (name) M.renameList(id, name) } } : null}>
        <PlayButtons empty={!rows.length} play={() => M.put(source, l.songs)} mix={() => M.shuffle(source, l.songs)} />
      </SleeveHead>
      <div class="body">
        {!rows.length && <Note>Empty. Songs you add stand here, in the order you add them.</Note>}
        <SongList rows={rows} label={`Songs in ${l.name}`} numbers="place" albums onOpen={(i) => M.put(source, l.songs, rows[i]!.key)} nowKey={now}
          {...(can ? { remove: (p: ReadonlySet<number>) => M.removeFromList(id, place(p)), move: (p: ReadonlySet<number>, i: number) => M.moveInList(id, place(p), to(i)) } : {})}
          zone={{ id: `list ${id}`, takes: () => can, drop: (d, i) => (d.from === `list ${id}` ? M.moveInList(id, new Set(d.keys), to(i)) : M.addToList(id, d.songs, to(i))) }} />
      </div>
      {can && <Line prompt="Add a song" />}
      {can && !isTouch.value && !split && <p class="hint">{isTyping.value ? <>Return adds the song and you keep typing. {keyName.mod}Return plays it next, {keyName.shift}Return queues it.</> : <>Press / to type here.</>}</p>}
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
  </form></Scroll>
}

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

const shelves: [Page, string][] = [['playlists', 'Playlists'], ['songs', 'Songs'], ['albums', 'Albums'], ['artists', 'Artists']]
function LibraryHead({ title, meta, children }: { title: string; meta: string; children?: ComponentChildren }) {
  const phone = shape.value === 'phone'
  return <><Head title={phone ? 'Library' : title} meta={phone ? undefined : meta}>{phone ? settingsButton() : children}</Head>
    {phone && <><nav class="segments" aria-label="Library">{shelves.map(([p, name]) => <a key={p} href={href(p)} aria-current={at.value.page === p ? 'page' : undefined}>{name}</a>)}</nav><div class="under-segments"><p class="meta">{meta}</p><div class="head-does">{children}</div></div></>}</>
}
function Sort<T extends string>({ value, options, onPick }: { value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return <label class="sort"><span class="hidden">Sort by</span><select value={value} onChange={(e) => onPick(e.currentTarget.value as T)}>{options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select><Icon name="down" /></label>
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
  const songs = useMemo(() => (sort === 'title' ? lib.songs : sort === 'artist' ? lib.albums.flatMap((a) => a.songs) : [...lib.albums].sort((a, b) => (a.created < b.created ? 1 : -1)).flatMap((a) => a.songs)), [lib, sort])
  const rows = useMemo(() => toRows(songs), [songs]), names = useMemo(() => (sort === 'new' ? [] : songs.map((s) => (sort === 'title' ? s.title : lib.album(s.albumId)?.artist ?? s.artist))), [songs])
  return <><Scroll class={names.length >= 60 ? 'pad lettered' : 'pad'}>
    <LibraryHead title="Songs" meta={sum(songs)}><Sort value={sort} options={[['title', 'Title'], ['artist', 'Artist'], ['new', 'Newest']]} onPick={(v) => { songSort.value = v }} /><Button icon="shuffle" onClick={() => M.shuffle({ kind: 'songs', id: '', title: 'all songs' }, ids(songs))}>Shuffle</Button></LibraryHead>
    <SongList rows={rows} label="All songs" albums onOpen={(i) => M.playNow(songs[i]!.id)} />
  </Scroll><Letters names={names} row={() => document.querySelector<HTMLElement>('.page .row')?.offsetHeight ?? 54} /></>
}

type AlbumSort = 'artist' | 'name' | 'year' | 'new'
const albumSort = signal<AlbumSort>('artist')
export function Albums() {
  const lib = M.library.value, sort = albumSort.value
  const albums = useMemo(() => (sort === 'artist' ? lib.albums : [...lib.albums].sort((a, b) => (sort === 'name' ? byName(a.name, b.name) : sort === 'year' ? b.year - a.year : a.created < b.created ? 1 : -1))), [lib, sort])
  return <Scroll class="pad"><LibraryHead title="Albums" meta={count(albums.length, 'album')}><Sort value={sort} options={[['artist', 'Artist'], ['name', 'Title'], ['year', 'Year'], ['new', 'Newest']]} onPick={(v) => { albumSort.value = v }} /></LibraryHead>
    <div class="tiles">{albums.map((a) => <AlbumTile key={a.id} album={a} />)}</div></Scroll>
}
export function Artists() {
  const all = M.library.value.artists
  return <Scroll class="pad"><LibraryHead title="Artists" meta={count(all.length, 'artist')} /><div class="columns people">{all.map((a) => <ArtistLine key={a.id} artist={a} />)}</div></Scroll>
}
const ArtistLine = ({ artist: a }: { artist: Artist }) => <a class="person" href={href('artist', a.id)}><Cover id={a.albums.at(-1)?.cover ?? ''} name={a.name} /><span class="names"><span class="title"><span>{a.name}</span></span><span class="artist">{count(a.albums.length, 'album')}</span></span></a>

export function AlbumPage({ id }: { id: string }) {
  const a = M.library.value.album(id), rows = useMemo(() => toRows(a?.songs ?? []), [a])
  if (!a) return M.state.value === 'ready' ? <Scroll class="pad"><Head title="This album isn't in your library" /></Scroll> : null
  const source = M.albumSource(a), all = ids(a.songs)
  return <Scroll>
    <SleeveHead title={a.name} by={<a href={href('artist', a.artistId || a.artist)}>{a.artist}</a>} meta={[a.year || '', sum(a.songs)].filter(Boolean).join(' · ')} cover={a.cover} art={<Cover id={a.cover} name={a.name} size={480} eager />}
      more={(e) => showMenu(a.name, [{ label: 'Play next', act: () => M.playNext(all) }, { label: 'Add to queue', act: () => M.addToQueue(all) }, listsItem(all), { label: 'Go to artist', line: true, act: () => open('artist', a.artistId || a.artist) }], e)}>
      <PlayButtons empty={!all.length} play={() => M.put(source, all)} mix={() => M.shuffle(source, all)} />
    </SleeveHead>
    <div class="body"><SongList rows={rows} label={`Songs on ${a.name}`} numbers="track" covers={false} hideArtist={a.artist} onOpen={(i) => M.put(source, all, i)} /></div>
  </Scroll>
}
export function ArtistPage({ id }: { id: string }) {
  const a = M.library.value.artist(id), songs = useMemo(() => a?.albums.flatMap((x) => x.songs) ?? [], [a]), rows = useMemo(() => toRows(songs), [songs])
  if (!a) return M.state.value === 'ready' ? <Scroll class="pad"><Head title="This artist isn't in your library" /></Scroll> : null
  const source = { kind: 'artist', id: a.id, title: a.name } as const
  return <Scroll class="pad"><Head title={a.name} meta={`${count(a.albums.length, 'album')} · ${sum(songs)}`}><PlayButtons empty={!songs.length} play={() => M.put(source, ids(songs))} mix={() => M.shuffle(source, ids(songs))} /></Head>
    <div class="tiles">{a.albums.map((x) => <AlbumTile key={x.id} album={x} year />)}</div>
    <section class="shelf"><h2>Songs</h2><SongList rows={rows} label={`Songs by ${a.name}`} albums hideArtist={a.name} onOpen={(i) => M.put(source, ids(songs), i)} /></section></Scroll>
}

// MARK: search

export function Search() {
  const q = searchText.value, all = useMemo(() => M.library.value.find(q), [q, M.library.value]), few = shape.value === 'phone' ? 6 : 12
  const cards = [...all.artists.slice(0, few / 2).map((a) => ({ key: a.id, to: href('artist', a.id), name: a.name, sub: 'Artist', cover: a.albums.at(-1)?.cover ?? '' })), ...all.albums.slice(0, few).map((a) => ({ key: a.id, to: href('album', a.id), name: a.name, sub: `Album · ${a.artist}`, cover: a.cover }))]
  return <div class="writing searching"><div class="pad search-top"><Head title="Search" /><Line prompt="Songs, albums, artists" search />
    {isSearching.value && cards.length > 0 && <nav class="cards" aria-label="Artists and albums">{cards.map((c) => <a key={c.key} href={c.to}><Cover id={c.cover} name={c.name} /><span class="names"><span class="title"><span>{c.name}</span></span><span class="artist">{c.sub}</span></span></a>)}</nav>}</div>
    <Scroll class="pad" id="search">
      {isSearching.value ? (found.value.length || !cards.length ? <Results /> : null)
        : <><Note>{shape.value === 'phone' ? 'A tap plays a song, and your queue goes on afterwards.' : <>Return plays a song, and your queue goes on afterwards. {keyName.mod}Return plays it next, {keyName.shift}Return adds it to the queue.</>}</Note>
          {M.songsLately.value.length > 0 && <Shelf title="Songs you played lately"><div class="columns">{M.songsLately.value.slice(0, 12).flatMap((id) => { const s = M.library.value.song(id); return s ? [<SmallSong key={id} song={s} />] : [] })}</div></Shelf>}</>}
    </Scroll></div>
}

// MARK: settings

export function Settings() {
  const lib = M.library.value, keys: [string, string][] = [
    ['Space', 'Play or pause'], ['/', 'Type into the line of this page, or search'], [`${keyName.mod}K`, 'Search'], [`${keyName.mod}Z`, 'Take back the last change to a playlist or the queue'], ['Shift ← →', 'Previous or next song'], ['P', 'Now playing'],
    ['↩', 'In the line: what the line is for'], [`${keyName.mod}↩`, 'In the line: play next'], [`${keyName.shift}↩`, 'In the line: add to the queue'], [`${keyName.alt}↩`, 'In the line: play now'], ['↑ ↓', 'Pick a song, with Shift several'], [`${keyName.alt}↑ ↓`, 'In a list: move the song'], [isMac ? '⌫' : 'Del', 'In a list: remove the song'], ['M', "In a list: open the song's menu"], ['Esc', 'Give back one thing at a time'],
  ]
  return <Scroll class="pad settings"><Head title="Settings" />
    <section><h2>Sound</h2><fieldset><legend class="hidden">What to play</legend>{([['original', 'As it is on the server', 'Files this browser can’t play are converted.'], ['opus192', 'Smaller files', 'Opus at 192 kbit/s. Small files stay as they are.'], ['opus96', 'Smallest files', 'Opus at 96 kbit/s, for a slow or costly connection.']] as [Quality, string, string][]).map(([v, name, note]) =>
      <label class="choice" key={v}><input type="radio" name="quality" checked={M.quality.value === v} onChange={() => { M.quality.value = v; M.say('Counts from the next song on') }} /><span><b>{name}</b><small>{note}</small></span></label>)}</fieldset></section>
    <section><h2>Server</h2><dl><dt>Signed in as</dt><dd>{M.user.value}</dd><dt>Library</dt><dd>{count(lib.songs.length, 'song')}, {count(lib.albums.length, 'album')}</dd><dt>State</dt><dd>{M.isOffline.value ? "Can't be reached" : M.waiting.value ? `${count(M.waiting.value, 'playlist')} still to send` : 'Connected'}</dd></dl>
      <p class="meta">needle writes playlists on the server and nothing else. What you played stays in this browser.</p>
      <div class="buttons">{isStraight() ? <a class="button" href="app/">Open Navidrome</a> : <Button onClick={() => void M.leave()}>Sign out</Button>}</div></section>
    {shape.value !== 'phone' && <section><h2>Keys</h2><dl class="keys">{keys.map(([k, what]) => <Fragment key={k}><dt><kbd>{k}</kbd></dt><dd>{what}</dd></Fragment>)}</dl></section>}
  </Scroll>
}
