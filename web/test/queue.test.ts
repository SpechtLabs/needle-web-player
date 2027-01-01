import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as Q from '../src/queue.ts'

const list = { kind: 'playlist', id: 'p', title: 'List' } as const
const line = (q: Q.Queue) => [q.current, ...q.added, ...q.rest].map((e) => e?.song ?? '-').join('')
const start = () => Q.put(Q.empty, list, [...'abcde'], 1)

test('the song that plays, what was added, then the rest', () => {
  let q = start()
  assert.equal(line(q), 'bcde')
  q = Q.addToQueue(q, ['x'])
  q = Q.playNext(q, ['n'])
  q = Q.playNext(q, ['m'])
  q = Q.addToQueue(q, ['y'])
  assert.equal(line(q), 'bmnxycde')
  assert.deepEqual(q.added.map((e) => e.song), ['m', 'n', 'x', 'y'])
})

test('several songs at once keep their order', () => assert.equal(line(Q.playNext(start(), ['1', '2'])), 'b12cde'))

test('one song now is an interruption, and the queue goes on afterwards', () => {
  let q = Q.addToQueue(start(), ['x'])
  q = Q.playNow(q, 'z')
  assert.equal(line(q), 'zxcde')
  q = Q.forward(q)
  assert.equal(line(q), 'xcde')
  q = Q.forward(q)
  assert.equal(line(q), 'cde')
})

test('putting on something else leaves the added songs alone', () => {
  const q = Q.put(Q.addToQueue(start(), ['x']), { ...list, id: 'q' }, ['1', '2', '3'])
  assert.equal(line(q), '1x23')
})

test('going back puts the later songs in front again', () => {
  let q = Q.forward(Q.forward(Q.addToQueue(start(), ['x'])))
  assert.equal(line(q), 'cde')
  q = Q.back(q)
  assert.equal(line(q), 'xcde')
  q = Q.back(q)
  assert.equal(line(q), 'bxcde')
  q = Q.back(q)
  assert.equal(line(q), 'axbcde')
  assert.equal(Q.back(q), q)
})

test('jumping into the rest skips what lies before and keeps the added songs', () => {
  const q = Q.addToQueue(start(), ['x']), to = Q.go(q, q.rest[1]!.key)
  assert.equal(line(to), 'dxe')
  assert.deepEqual(to.played.map((e) => e.song), ['a', 'b', 'c'])
})

test('a song lands in the group it was dropped in', () => {
  let q = Q.addToQueue(start(), ['x', 'y'])
  q = Q.move(q, [q.rest[2]!.key], 'added', 1)
  assert.equal(line(q), 'bxeycd')
  q = Q.move(q, [q.added[0]!.key], 'rest', 1)
  assert.equal(line(q), 'beycxd')
  assert.deepEqual(q.rest.map((e) => e.added), [false, false, false])
  q = Q.move(q, [q.rest[0]!.key], 'rest', 3)
  assert.equal(line(q), 'beyxdc')
})

test('shuffling leaves the added songs alone and can be taken back', () => {
  let q = Q.setShuffled(Q.addToQueue(start(), ['x']), true, () => 0)
  assert.notEqual(line(q), 'bxcde')
  assert.equal(line(q).slice(0, 2), 'bx')
  q = Q.setShuffled(q, false)
  assert.equal(line(q), 'bxcde')
})

test('songs added to an empty queue wait there', () => {
  const q = Q.addToQueue(Q.empty, ['x', 'y'])
  assert.equal(q.current?.song, 'x')
  assert.equal(line(q), 'xy')
})

test('undo gives back what came next, without what was played since', () => {
  const old = Q.addToQueue(start(), ['x', 'y'])
  let q = Q.clearAdded(old)
  assert.equal(line(Q.bringBack(q, old)), 'bxycde')
  q = Q.forward(q)
  assert.equal(line(Q.bringBack(q, old)), 'cxyde')
})

test('starting over leaves out what was added by hand', () => {
  let q = Q.put(Q.empty, list, ['a', 'b'])
  q = Q.forward(Q.forward(Q.playNext(q, ['x'])))
  assert.equal(line(q), 'b')
  assert.equal(line(Q.startOver(q)), 'ab')
})

test('a saved queue comes back without songs that are gone', () => {
  const q = Q.addToQueue(start(), ['x']), saved = JSON.parse(JSON.stringify(Q.save(q)))
  assert.equal(line(Q.load(saved, () => true)), 'bxcde')
  assert.equal(line(Q.load(saved, (s) => s !== 'b')), 'xcde')
  assert.equal(Q.load(saved, () => false), Q.empty)
})

test('a list that is still being written carries the queue along', () => {
  let q = Q.put(Q.empty, list, ['a', 'b'])
  q = Q.follow(Q.addToQueue(q, ['x']), [...'abcd'])
  assert.equal(line(q), 'axbcd', 'new songs come last, added ones stay first')
  const key = q.rest[0]!.key
  q = Q.follow(q, [...'zabec'])
  assert.equal(line(q), 'axbec', 'what comes before the song that plays is over'); assert.equal(q.rest[0]!.key, key, 'the same row')
  q = Q.follow(q, [...'zbec'])
  assert.equal(q.current?.song, 'a', 'taken out while it plays, it still goes on')
  const s = Q.follow(Q.putShuffled(Q.empty, list, [...'abcd'], () => 0), [...'abcdef'])
  assert.deepEqual([s.current!.song, ...s.rest.map((e) => e.song)].sort(), [...'abcdef'], 'shuffled, nothing twice and nothing missing')
  assert.equal(s.shuffled, true)
})
