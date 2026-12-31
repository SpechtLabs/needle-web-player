import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeLibrary } from '../../mock/library.ts'
import { Library, type Song } from '../src/library.ts'
import { addPlay, addSkip, noHistory, type History } from '../src/marks.ts'
import { steered } from '../src/steer.ts'
import { Taste, type Evidence } from '../src/taste.ts'

const raw = makeLibrary(), now = Date.UTC(2026, 11, 20, 12), days = 86400e3
const lib = new Library(raw.flatMap((a) => a.song.map((s): Song => ({ id: s.id, title: s.title, artist: s.artist, artistId: s.artistId, album: s.album, albumId: s.albumId, track: s.track, disc: 1, year: s.year, seconds: s.duration, suffix: s.suffix, type: '', kbps: 0, hertz: 0, bits: 0, bytes: 0, genres: [s.genre] }))),
  raw.map((a) => ({ id: a.id, name: a.name, artist: a.artist, artistId: a.artistId, cover: '', year: a.year, created: '2020-01-01T00:00:00Z' })))
const album = (n: string) => lib.albums.find((a) => a.name === n)!
const plays = (songs: readonly Song[], ago: number, times = 1): History => songs.flatMap((s) => Array<Song>(times).fill(s)).reduce((h, s) => addPlay(h, { song: s.id, album: s.albumId, at: now - ago * days, whole: true }), noHistory)
const taste = (e: Partial<Evidence> = {}) => new Taste({ library: lib, history: noHistory, playlists: [], loved: new Set(), now, rating: () => 0, read: 0, ...e })
const fit = (t: Taste, n: string) => t.fit(album(n).songs.at(-1)!, album(n)).score

test('what is played shapes what is picked', () => {
  const t = taste({ history: plays(album('Paper Harbour').songs.slice(0, 5), 3, 4) })
  assert.ok(fit(t, 'Ferry Songs') > fit(t, 'Wires'), 'the same artist'); assert.ok(fit(t, 'Two Rivers, One Coat') > fit(t, 'Wires'), 'the same genre')
})
test('a mix is varied and has surprises', () => {
  const p = taste({ history: plays(album('Paper Harbour').songs, 1, 9) }).picks(12), songs = p.songs.map((x) => lib.song(x.id)!), n = new Map<string, number>()
  for (const s of songs) n.set(s.artist, (n.get(s.artist) ?? 0) + 1)
  assert.equal(new Set(songs).size, 12); assert.ok(Math.max(...n.values()) <= 2)
  assert.ok(p.songs.some((x) => x.reason.kind === 'detour'))
  for (let i = 1; i < songs.length; i++) assert.notEqual(songs[i]!.artist, songs[i - 1]!.artist)
})
test('the choice holds for a day and then changes', () => {
  const on = (d: number) => JSON.stringify(taste({ history: plays(album('Wires').songs, 60), now: now + d }).picks().songs)
  assert.equal(on(0), on(3600e3)); assert.notEqual(on(0), on(days))
})
test('old plays fade, and skips and low ratings count against', () => {
  const a = album('Wires'), b = album('Slow Elevator'), h = plays(b.songs.slice(0, 3), 1)
  const t = taste({ history: { ...h, plays: [...plays(a.songs.slice(0, 3), 300).plays, ...h.plays] } })
  assert.ok(fit(t, 'Slow Elevator') > fit(t, 'Wires'))
  const s = taste({ history: a.songs.reduce((x, y) => addSkip(x, { song: y.id, album: a.id, at: now, whole: false }), noHistory) })
  assert.ok(fit(s, 'Wires') < 0)
  const bad = b.songs[0]!.id
  assert.ok(!taste({ rating: (x) => (x.id === bad ? 1 : 0) }).picks(200).songs.some((x) => x.id === bad))
})
test('ratings steer', () => {
  const h = plays(album('Paper Harbour').songs, 40, 3), who = album('Paper Harbour').artistId
  const picks = (e: Partial<Evidence>, d = 0) => taste({ history: h, now: now + d * days, ...e }).picks().songs.map((x) => lib.song(x.id)!)
  const of = (n: number) => { let sum = 0; for (let d = 0; d < 20; d++) sum += picks({ artist: (id) => (id === who ? n : 0) }, d).filter((s) => s.artistId === who).length; return sum }
  const usual = of(0), fewer = of(2)
  assert.ok(usual > 20 && fewer < usual * 0.6, `${usual} ${fewer}`); assert.equal(of(1), 0)
  const first = picks({})[0]!
  assert.ok(!picks({ rating: (s) => (s.id === first.id ? 1 : 0) }).some((s) => s.id === first.id))
  assert.ok(!taste({ history: h, artist: (id) => (id === who ? 1 : 0) }).picks().albums.some((a) => lib.album(a.id)!.artistId === who))
})
test('what happened after the moment does not count yet', () => {
  const h = plays(album('Paper Harbour').songs, 2, 3), later = plays(album('Wires').songs, -0.2, 3)
  assert.deepEqual(taste({ history: { ...h, plays: [...later.plays, ...h.plays] } }).picks(), taste({ history: h }).picks())
})
test('steering goes by stars', () => {
  const all = [0, 3, 4, 5, 2, 1]
  assert.deepEqual(all.map((n) => steered(n, 'more')), [4, 4, 5, 5, 0, 2]); assert.deepEqual(all.map((n) => steered(n, 'less')), [2, 2, 0, 4, 2, 2])
  assert.equal(steered(5, 'never'), 1); assert.equal(steered(1, 'neutral'), 0)
})
test('company in playlists counts', () => {
  const [a, b] = [album('Wires'), album('Lemon Arcade')], t = taste({ playlists: [[a.songs[0]!.id, b.songs[0]!.id]], loved: new Set(a.songs.map((s) => s.id)) })
  assert.ok(fit(t, 'Lemon Arcade') > fit(t, 'Winterkleid'))
})
test('what sounds like a liked song comes up', () => {
  const liked = album('Paper Harbour').songs[2]!, far = album('Winterkleid'), h = plays(album('Paper Harbour').songs, 2, 3), e = { history: h, loved: new Set([liked.id]) }
  const before = taste(e); assert.equal(before.seeds[0], liked.id); assert.equal(before.seeds.length, 2)
  const sounds = { [liked.id]: far.songs.map((s) => s.id) }, after = taste({ ...e, sounds }), first = after.fit(far.songs[0]!, far)
  assert.deepEqual(first.reason, { kind: 'sound', name: liked.title }); assert.ok(first.score > before.fit(far.songs[0]!, far).score + 0.2)
  assert.ok(first.score > after.fit(far.songs.at(-1)!, far).score, 'the closest first')
  const never = taste({ ...e, sounds, rating: (s) => (s.albumId === far.id ? 1 : 0) }).picks()
  assert.ok(!never.songs.some((x) => lib.song(x.id)!.albumId === far.id))
})
test('mood and tempo count where they are known', () => {
  const near = album('Wires'), like = album('Paper Harbour'), tag = (s: Song): Song => s.albumId === like.id ? { ...s, moods: ['relaxed'], bpm: 72 } : s.albumId === near.id ? { ...s, ...(s === near.songs[0] ? { moods: ['Relaxed'], bpm: 146 } : { moods: ['aggressive'], bpm: 110 }) } : s
  const tagged = new Library(lib.songs.map(tag), lib.albums as never), h = plays(like.songs, 2, 3), t = taste({ library: tagged, history: h }), a = tagged.albums.find((x) => x.id === near.id)!
  assert.ok(t.fit(a.songs[0]!, a).score > t.fit(a.songs[1]!, a).score + 0.1)
  const other = album('Winterkleid')
  assert.equal(t.fit(other.songs[0]!, other).score, taste({ history: h }).fit(other.songs[0]!, other).score)
})
test('without anything known there is still a mix', () => { const t = taste(), p = t.picks(); assert.ok(!t.isInformed); assert.equal(p.songs.length, 25); assert.equal(p.albums.length, 12) })
test('own plays are not counted again from the server', () => {
  const s = lib.songs[0]!, one = new Library([{ ...s, plays: 1 }, lib.songs.find((x) => x.artist !== s.artist)!], lib.albums as never), h = addPlay(noHistory, { song: s.id, album: s.albumId, at: now - 300 * days, whole: true })
  const of = (read: number) => new Taste({ library: one, history: h, playlists: [], loved: new Set(), now, rating: () => 0, read }).isInformed
  assert.ok(of(now) && of(0))
})
