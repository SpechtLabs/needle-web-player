// Artists: their pictures, who's on a song, and what two of them have together.
import { Fragment } from 'preact'
import { credit, peopleOf, type Artist, type Song } from '../library.ts'
import * as M from '../model.ts'
import { href, open } from '../route.ts'
import { count } from '../say.ts'
import type { Source } from '../queue.ts'
import { Icon } from './icons.tsx'
import { showMenu, type Item } from './menu.tsx'
import { Cover } from './parts.tsx'

/** "A & B", "A, B & C", "A, B, C & 5 others" */
export const names = (n: readonly string[], most = 3) => (n.length < 2 ? n[0] ?? '' : n.length > most + 1 ? `${n.slice(0, most).join(', ')} & ${n.length - most} others` : `${n.slice(0, -1).join(', ')} & ${n.at(-1)}`)
export const idOf = (people: readonly { id: string }[]) => people.map((p) => p.id).join(',')
/** The same as in the apps, so that a device that's controlled knows what it plays. */
export const togetherSource = (people: readonly Artist[]): Source => ({ kind: 'songs', id: ['together', ...people.map((p) => p.id).sort()].join('\n'), title: names(people.map((p) => p.name)) })
/** "4 albums · 40 songs", "On 2 songs", "Produced 4 songs" */
export function about(a: Artist): string {
  const n = M.library.value.once(a.all).length
  return a.albums.length ? `${count(a.albums.length, 'album')} · ${count(n, 'song')}` : n ? `On ${count(n, 'song')}` : `Produced ${count(a.made.length, 'song')}`
}
/** "with B & C": who's on it besides these. */
export function others(s: Song, besides: readonly string[]): string {
  const all = peopleOf(s), left = all.filter((p) => !besides.includes(p.id))
  return left.length && left.length < all.length ? `with ${names(left.map((p) => p.name), 9)}` : ''
}

/** An artist's picture is round, so it isn't taken for an album. */
export const Portrait = ({ artist: a, size }: { artist: Artist; size?: 160 | 480 }) => <span class="portrait"><Cover id={M.library.value.faceOf(a)} name={a.name} {...(size ? { size } : {})} /></span>
export const Portraits = ({ artists, size }: { artists: readonly Artist[]; size?: 160 | 480 }) => <span class="portraits" aria-hidden="true">{artists.slice(0, 3).map((a) => <Portrait key={a.id} artist={a} {...(size ? { size } : {})} />)}</span>
export const ArtistLine = ({ artist: a, says, to }: { artist: Artist; says?: string; to?: string }) => <a class="person" href={to ?? href('artist', a.id)}><Portrait artist={a} /><span class="names"><span class="title"><span>{a.name}</span></span><span class="artist">{says ?? about(a)}</span></span></a>

/** Everybody an artist shares songs with, the closest first. */
export function Companions({ artist: a }: { artist: Artist }) {
  const all = M.library.value.companions(a.id)
  return all.length ? <section class="shelf"><h2>Together with <small>{all.length}</small></h2><nav class="friends" aria-label="Together with">{all.map((f) => <a key={f.artist.id} href={href('together', idOf([a, f.artist]))} aria-label={`Together with ${f.artist.name}, ${count(f.count, 'song')}`}><Portrait artist={f.artist} /><b>{f.artist.name}</b><small>{count(f.count, 'song')}</small></a>)}</nav></section> : null
}

const known = (s: Song) => peopleOf(s).flatMap((p) => M.library.value.artist(p.id) ?? [])
/** Everybody on a song, what they have together, and who produced it. */
export function creditItems(s: Song): Item[] {
  const lib = M.library.value, people = known(s), makers = (s.makers ?? []).flatMap((p) => lib.artist(p.id) ?? [])
  const shared = (who: Artist[]) => ({ who, n: lib.together(who.map((p) => p.id)).length })
  // All of them if they share more than this song, else the pairs who do.
  const all = shared(people), first = people.slice(0, 8), some = all.n > 1 ? [all] : people.length > 2 ? first.flatMap((a, i) => first.slice(i + 1).map((b) => shared([a, b]))).filter((x) => x.n > 1).sort((a, b) => b.n - a.n).slice(0, 3) : []
  return [
    ...people.map((a): Item => ({ label: a.name, act: () => open('artist', a.id) })),
    ...some.map(({ who, n }, i): Item => ({ label: some.length === 1 ? 'Together' : names(who.map((p) => p.name)), note: some.length === 1 ? `${names(who.map((p) => p.name))} · ${count(n, 'song')}` : `Together · ${count(n, 'song')}`, line: !i, act: () => open('together', idOf(who)) })),
    ...makers.map((a, i): Item => ({ label: a.name, note: 'Producer', line: !i, act: () => open('artist', a.id) })),
  ]
}
/** For a menu: one artist, or a list of everybody. */
export function artistItem(s: Song): Item[] {
  const all = creditItems(s), album = M.library.value.album(s.albumId), one = known(s)[0]?.id ?? album?.artistId
  return all.length > 1 ? [{ label: 'Go to artist', items: all }] : one ? [{ label: 'Go to artist', act: () => open('artist', one) }] : []
}

/** The credit as it's written. One artist is a way to them; with several it opens a list of everybody. */
export function CreditLine({ song: s, class: c = '' }: { song: Song; class?: string }) {
  const people = peopleOf(s), items = creditItems(s)
  if (people.length < 2) return <button type="button" class={`credit ${c}`} disabled={!items.length} onClick={() => items[0]?.act?.()}>{s.artist}</button>
  const words = people.length > 4 ? <>{people.slice(0, 3).map((p) => p.name).join(', ')}<i> & {people.length - 3} others</i></> : credit(s.artist, people).map((p, i) => <Fragment key={i}>{p.id ? p.text : <i>{p.text}</i>}</Fragment>)
  return <button type="button" class={`credit ${c}`} aria-haspopup="menu" aria-label={`${s.artist}. Shows who is on this song`} onClick={(e) => showMenu('On this song', items, e)}><span>{words}</span><Icon name="down" /></button>
}
