import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fold, Library, type Song } from '../src/library.ts'

let n = 0
const song = (title: string, artist: string, album: string, more: Partial<Song> = {}): Song => ({
  id: `s${++n}`, title, artist, artistId: artist, album, albumId: album, track: n, disc: 1, year: 2000, seconds: 200,
  suffix: 'flac', type: 'audio/flac', kbps: 900, hertz: 44100, bits: 16, bytes: 1, ...more,
})
const make = (songs: Song[]) => new Library(songs, [...new Map(songs.map((s) => [s.albumId, { id: s.albumId, name: s.album, artist: s.artist, artistId: s.artistId, cover: s.albumId, year: s.year, created: '' }])).values()])
const lib = make([
  song('Rideaux tirés', 'Marguerite Sable', 'La chambre verte'), song('Paper Harbour', 'Tamsin Verloren', 'Paper Harbour'), song('The Paper Lantern', 'Oskar Vindelrot', 'Gravel'),
  song('Gulls', 'Tamsin Verloren', 'Paper Harbour'), song('Honey, Don’t', 'Oskar Vindelrot', 'Gravel'), song('雨のホーム', '月島トラム', '月の電車'), song('Harbour Papers', 'Nima', 'Lemon'), song('Paper', 'Nima', 'Lemon'),
])
const titles = (q: string) => lib.findSongs(q).map((s) => s.title)

test('accents, case and apostrophes make no difference', () => {
  assert.deepEqual(titles('TIRES'), ['Rideaux tirés'])
  assert.deepEqual(titles('dont'), ['Honey, Don’t'])
  assert.equal(fold('Älven, senare'), 'alven senare')
})
test('beginnings of words, in any order, across title, artist and album', () => {
  assert.deepEqual(titles('verl gul'), ['Gulls'])
  assert.deepEqual(titles('ulls'), [])
})
test('the title counts more than the artist, and the artist more than the album', () => {
  assert.deepEqual(titles('paper'), ['Paper', 'Paper Harbour', 'Harbour Papers', 'The Paper Lantern', 'Gulls'])
})
test('typing on, going back and starting anew find the same', () => {
  const whole = titles('paper h')
  titles('p'); titles('pap')
  assert.deepEqual(titles('paper h'), whole)
  titles('paper harbour x')
  assert.deepEqual(titles('paper h'), whole)
  assert.deepEqual(titles('honey'), ['Honey, Don’t'])
})
test('Japanese is found anywhere, and keeps its marks', () => {
  assert.deepEqual(titles('ホーム'), ['雨のホーム'])
  assert.deepEqual(titles('ボーム'), [])
})
test('nothing typed finds nothing', () => { assert.deepEqual(titles('  '), []); assert.deepEqual(titles('?'), []) })
test('albums and artists', () => {
  const f = lib.find('verloren')
  assert.deepEqual([f.artists.map((a) => a.name), f.albums.map((a) => a.name)], [['Tamsin Verloren'], ['Paper Harbour']])
})
test('fifty thousand songs are searched in the time of a frame or two', () => {
  const big = make(Array.from({ length: 50000 }, (_, i) => song(`Song number ${i}`, `Artist ${i % 900}`, `Album ${i % 4000}`)))
  big.findSongs('warm up')
  const t = performance.now()
  assert.ok(big.findSongs('so').length === 50000)
  assert.ok(performance.now() - t < 400, `${performance.now() - t} ms`)
})
