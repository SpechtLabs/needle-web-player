import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import type { Song } from '../src/library.ts'
import { md5 } from '../src/md5.ts'
import { merge, moved } from '../src/merge.ts'
import { clock, length } from '../src/say.ts'
import { address, choose, soundLine } from '../src/sound.ts'

test('md5 is the same as everybody else’s', () => {
  for (const s of ['', 'a', 'sesame', 'ü€😀', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'y'.repeat(1000)]) assert.equal(md5(s), createHash('md5').update(s).digest('hex'))
})

test('changes from two devices are put together', () => {
  const m = (b: string, x: string, y: string) => merge([...b], [...x], [...y]).join('')
  assert.equal(m('abc', 'abc', 'abcd'), 'abcd')
  assert.equal(m('abc', 'cab', 'abc'), 'cab')
  assert.equal(m('abc', 'abcx', 'aybc'), 'aybcx')
  assert.equal(m('abc', 'cba', 'ac'), 'ca')
  assert.equal(m('abc', 'abcx', 'abcx'), 'abcx')
  assert.equal(m('ab', 'abx', 'abxy'), 'abxy')
  assert.equal(m('ab', '', 'abc'), 'c')
})
test('moving songs within a list', () => {
  const m = (places: number[], to: number) => moved([...'abcde'], new Set(places), to).join('')
  assert.equal(m([0], 5), 'bcdea')
  assert.equal(m([4], 0), 'eabcd')
  assert.equal(m([1, 3], 3), 'acbde')
  assert.equal(m([0, 4], 2), 'baecd')
})

const song = (more: Partial<Song>) => ({ id: '1', suffix: 'flac', kbps: 900, bits: 16, hertz: 44100, ...more }) as Song
const chrome = (t: string) => t !== '' && !t.includes('alac') && !t.includes('aiff')
test('the original wherever the browser can play it', () => {
  assert.equal(choose(song({}), 'original', chrome).format, 'raw')
  assert.equal(choose(song({ suffix: 'm4a', bits: 0, kbps: 256 }), 'original', chrome).format, 'raw')
  const alac = choose(song({ suffix: 'm4a' }), 'original', chrome)
  assert.deepEqual([alac.format, alac.why], ['opus', 'browser'])
  assert.equal(choose(song({ suffix: 'm4a' }), 'original', () => true).format, 'raw')
  assert.equal(choose(song({ suffix: 'wma', kbps: 128 }), 'original', chrome).format, 'opus')
  assert.equal(choose(song({}), 'original', chrome, true).why, 'failed')
})
test('smaller files, but a small one isn’t encoded again', () => {
  assert.equal(choose(song({}), 'opus192', chrome).format, 'opus')
  assert.equal(choose(song({ suffix: 'mp3', kbps: 256, bits: 0 }), 'opus192', chrome).format, 'raw')
  assert.equal(choose(song({ suffix: 'mp3', kbps: 320, bits: 0 }), 'opus192', chrome).format, 'opus')
  assert.equal(choose(song({}), 'opus96', (t) => !t.includes('opus')).format, 'mp3')
})
test('what is said about it', () => {
  const s = song({})
  assert.equal(soundLine(s, choose(s, 'original', chrome)), 'FLAC, 44.1 kHz, 16 bit, as it is on the server')
  assert.equal(soundLine(s, choose(s, 'opus192', chrome)), 'Opus, 192 kbit/s, converted from FLAC')
  assert.equal(address(choose(s, 'opus192', chrome), 61.7), 'rest/stream?id=1&format=opus&maxBitRate=192&timeOffset=61')
})
test('times', () => { assert.equal(clock(187), '3:07'); assert.equal(clock(3760), '1:02:40'); assert.equal(length(5880), '1 h 38 min'); assert.equal(length(40), '1 minute') })
