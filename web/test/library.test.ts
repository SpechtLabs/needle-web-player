import assert from 'node:assert/strict'
import { test } from 'node:test'
import { credit, fit, fold, isNear, Library, type Song } from '../src/library.ts'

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
test('a slip of the finger still finds it, but says so', () => {
  const f = lib.find('marguerte')
  assert.deepEqual([f.isClose, f.artists.map((a) => a.name)], [true, ['Marguerite Sable']])
  assert.deepEqual([lib.find('gull').isClose, lib.find('xq').songs.length, isNear('habrour', 'harbour'), isNear('gul', 'gum')], [undefined, 0, true, false])
})
test('a name counts as a whole, then by its beginning, and "the" and "and" do not matter', () => {
  assert.deepEqual([fit('The Quiet Ledger', 'quiet ledger'), fit('The Quiet Ledger', 'quiet'), fit('The Quiet Ledger', 'ledger'), fit('The Quiet Ledger', 'loud')], [3, 2, 1, 0])
  assert.equal(fit('Selkirk & Daughters', 'selkirk and daughters'), 3)
})
test('a recording on a single and an album is one song, and another length is another song', () => {
  const two = make([song('Once', 'Ann', 'Single', { seconds: 200 }), ...['Once', 'B', 'C', 'D'].map((t) => song(t, 'Ann', 'Album', { seconds: 201 })), song('Once', 'Ann', 'Live', { seconds: 260 })])
  const all = two.artist('Ann')!.all, once = two.once(all)
  assert.deepEqual([all.length, once.filter((s) => s.title === 'Once').map((s) => s.album)], [6, ['Album', 'Live']])
  assert.deepEqual(two.versions(once.find((s) => s.title === 'Once')!).map((s) => s.album), ['Single'])
})
test('who only produced is found, and has no songs of their own', () => {
  const x = make([song('Made', 'Ann', 'Album', { makers: [{ id: 'P', name: 'Pia' }] })]), pia = x.find('pia').artists[0]!
  assert.deepEqual([pia.all.length, pia.made.map((s) => s.title), x.find('ann').artists.length], [0, ['Made'], 1])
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

const duo = { people: ['V', 'H'], names: ['Vesna', 'Halvard'] }
const shared = make([
  song('Both', 'Vesna & Halvard', 'First', { artistId: 'V', ...duo }), song('His', 'Halvard feat. Vesna', 'Second', { artistId: 'H', people: ['H', 'V'], names: ['Halvard', 'Vesna'] }),
  song('Three', 'Vesna, Halvard & Ines', 'First', { artistId: 'V', people: ['V', 'H', 'I'], names: ['Vesna', 'Halvard', 'Ines'] }), song('Own', 'Vesna', 'First', { artistId: 'V' }), song('Alone', 'Halvard', 'Second', { artistId: 'H' }),
])
test('a song stands under everybody on it, and is in the library once', () => {
  const of = (id: string) => shared.artist(id)!.all.map((s) => s.title)
  assert.deepEqual([of('V'), of('H'), of('I')], [['Both', 'Three', 'Own', 'His'], ['Both', 'Three', 'His', 'Alone'], ['Three']])
  assert.deepEqual([shared.songs.length, shared.artist('V')!.guest, shared.artist('I')!.albums.length, shared.albums.length], [5, 1, 0, 2])
})
test('together means all of them', () => {
  assert.deepEqual(shared.together(['V', 'H']).map((s) => s.title), ['Both', 'Three', 'His'])
  assert.deepEqual([shared.together(['V', 'H', 'I']).length, shared.together(['V']).length, shared.together(['V', 'nobody']).length], [1, 0, 0])
  assert.deepEqual(shared.companions('V').map((c) => [c.artist.name, c.count]), [['Halvard', 3], ['Ines', 1]])
  assert.deepEqual(shared.find('ves halv').together.map((a) => a.name).sort(), ['Halvard', 'Vesna'])
  assert.deepEqual(shared.find('vesna').together, [])
})
test('a credit keeps its words and links its names', () => {
  const p = (...n: string[]) => n.map((name) => ({ id: name, name })), say = (l: string, a: ReturnType<typeof p>) => credit(l, a).map((x) => (x.id ? `[${x.text}]` : x.text)).join('')
  assert.equal(say('Ann feat. Ann Lee', p('Ann', 'Ann Lee')), '[Ann] feat. [Ann Lee]')
  assert.equal(say('Annabel & Ann', p('Ann', 'Annabel')), '[Annabel] & [Ann]')
  assert.equal(say('Ann and friends', p('Ann', 'Bob', 'Cid')), '[Ann], [Bob] & [Cid]')
  assert.equal(say('Selkirk & Daughters', p('Selkirk & Daughters')), '[Selkirk & Daughters]')
})
