import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as K from '../src/marks.ts'

const server = K.settleHearts(K.noHearts, { a: 10, b: 20 })

test('the last heart given comes first', () => {
  assert.deepEqual(K.lovedIds(server), ['b', 'a'])
  assert.deepEqual(K.lovedIds(K.setHeart(server, true, 'c', 30)), ['c', 'b', 'a'])
  assert.deepEqual(K.lovedIds(K.setHeart(server, false, 'b', 30)), ['a'])
})
test('a heart given and taken back leaves nothing on the list', () => {
  const h = K.setHeart(K.setHeart(server, true, 'c', 30), false, 'c', 31)
  assert.ok(!K.isLoved(h, 'c')); assert.deepEqual(h.given, {})
  assert.deepEqual(K.settleHearts(h, server.stars).taken, [], 'nothing left to send once the server was asked')
})
test('another device gives and takes hearts while one waits here', () => {
  const h = K.settleHearts(K.setHeart(server, true, 'c', 30), { b: 20, d: 25 })
  assert.deepEqual(K.lovedIds(h), ['c', 'd', 'b']); assert.deepEqual(Object.keys(h.given), ['c'])
})
test('changing your mind while it is on its way', () => {
  const wanted = K.setHeart(server, true, 'c', 30), h = K.sentHearts(K.setHeart(wanted, false, 'c', 31), true, ['c'], wanted)
  assert.ok(!K.isLoved(h, 'c')); assert.deepEqual(h.taken, ['c'])
  assert.deepEqual(K.sentHearts(h, false, ['c'], h), server)
})
test('a play counts from half a song or four minutes on', () => { assert.equal(K.enough(200), 100); assert.equal(K.enough(3000), 240) })
test('albums by when they were heard last', () => {
  const p = (album: string, at: number) => ({ song: `${album}1`, album, at, whole: false })
  const h = [p('x', 1), p('y', 2), p('x', 3)].reduce(K.addPlay, K.noHistory)
  assert.deepEqual(K.recentAlbums(h, 5), ['x', 'y']); assert.equal(h.since, 1)
  assert.ok(K.wasWhole(h, 2).plays[1]!.whole)
})
