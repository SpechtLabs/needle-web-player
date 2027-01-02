// Drives the built player in a headless browser against the mock, and listens to what it plays.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import type { Page } from 'playwright'
import { startMock } from '../mock/mock.ts'
import { startDemo, startFront } from './demo.ts'
import { go, isWebKit, launch, visit } from './shots.ts'

interface Win { needle: { player: { playing: { value: boolean }; time: { value: number }; song: { title: string } | null; elements: HTMLAudioElement[]; seek(t: number): void }; queue: { value: { current: { song: string } | null; added: { song: string }[]; rest: { song: string }[] } } } }
const axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
// Some of the checks: a part of a name, or PART=2/3 for every third one from the second on. PORT moves the servers, so parts can run side by side.
const only = process.argv[2], [part, parts] = (process.env.PART ?? '1/1').split('/').map(Number) as [number, number], port = Number(process.env.PORT ?? 4598)
const checks: [string, () => Promise<void>][] = []
const check = (name: string, f: () => Promise<void>) => { if (!only || name.includes(only)) checks.push([name, f]) }

let d = await startDemo({ port, mockPort: port + 1, build: !process.env.BUILT, speed: 0.1 })
const b = await launch().catch(async (e) => { await d.stop(); throw e })
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
const until = async (what: string, f: () => boolean | Promise<boolean>, ms = 6000) => { const t = Date.now(); while (!(await f())) { if (Date.now() - t > ms) throw new Error(`never: ${what}`); await new Promise((r) => setTimeout(r, 40)) } }
const queue = (p: Page) => p.evaluate(() => { const q = (window as never as Win).needle.queue.value; return { now: q.current?.song, added: q.added.map((e) => e.song), rest: q.rest.map((e) => e.song) } })
const titles = (p: Page) => p.locator('.body .row .title').allInnerTexts()
const open = async (size = 'laptop', hash = '/') => { const p = await visit(b, d.url, size, false); await go(p, hash); return p }
const there = (id: string) => d.mock.lists.find((l) => l.id === id)!.songs.map((s) => s.title)

check('sign-in keeps no secret where a script could read it', async () => {
  const c = await b.newContext(), p = await c.newPage()
  await p.goto(d.url)
  await p.fill('[name=user]', 'demo'); await p.fill('[name=password]', 'wrong'); await p.keyboard.press('Enter')
  await p.getByText("That name and password don't fit.").waitFor()
  await p.fill('[name=password]', 'demo'); await p.keyboard.press('Enter'); await p.waitForSelector('.app')
  const kept = await p.evaluate(() => JSON.stringify({ ...localStorage }) + document.cookie + performance.getEntriesByType('resource').map((r) => r.name).join())
  const [cookie] = await c.cookies(), session = JSON.parse(Buffer.from(cookie!.value, 'base64url').toString())
  assert.ok(cookie!.httpOnly && cookie!.sameSite === 'Strict')
  for (const s of [session.t, session.s, 'password']) assert.ok(!kept.includes(s) && !d.log().includes(s), `found ${s}`)
  await p.reload(); await p.waitForSelector('.app')
  await c.close()
})

check('the large button of a page pauses too', async () => {
  const p = await open(), main = p.locator('.buttons .button.main').first(), sounds = () => p.evaluate(() => (window as never as Win).needle.player.playing.value)
  for (const at of ['/playlist/pl-1', '/album/' + d.mock.song(d.mock.lists[0]!.songs[0]!.id)!.albumId, '/favorites']) {
    await go(p, at); await until('Play', async () => (await main.innerText()) === 'Play')
    await main.click(); await until('it plays', sounds); await until('Pause', async () => (await main.innerText()) === 'Pause')
    const { now } = await queue(p)
    await main.click(); await until('it pauses', async () => !(await sounds())); await until('Play again', async () => (await main.innerText()) === 'Play')
    await main.click(); await until('it goes on', sounds); assert.equal((await queue(p)).now, now)
  }
  await p.close()
})

check('a shared playlist stays in step, and each side does only what it may', async () => {
  const mine = d.mock.lists.find((l) => l.name === 'Kitchen, loud')!, before = [...mine.songs], n = before.length
  const ben = await visit(b, d.url, 'laptop', false, {}, 'ben'), demo = await open()
  const look = (p: Page) => p.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')) })
  try {
    assert.equal(await ben.getByText('Kitchen, loud').count(), 0)
    await demo.reload(); await demo.waitForSelector('.app'); await go(demo, `/playlist/${mine.id}`)
    await demo.getByRole('button', { name: 'Share', exact: true }).click()
    await demo.getByRole('dialog').getByText('What Ben can do').waitFor()
    await axeOn(demo, 'the sheet for sharing')
    await demo.getByRole('button', { name: 'Share with Ben' }).click()
    await demo.getByText('Shared with Ben').waitFor()
    await look(ben); await go(ben, '/playlists'); await ben.getByRole('heading', { name: 'Shared with you' }).waitFor(); await ben.getByText('From Demo').first().waitFor()
    // New until it was opened, and then marked as long as the page is open.
    mine.songs.push(d.mock.song(before[0]!.id)!); await new Promise((r) => setTimeout(r, 10500)); await look(ben); await ben.getByText('1 new song').waitFor()
    await ben.locator('.given a').click(); await until('songs', async () => (await titles(ben)).length === n + 1); assert.equal(await ben.locator('.body .row .new').count(), 1)
    await until('seen', async () => (await ben.evaluate(async () => (await (await fetch('shares')).json()).theirs[0].fresh.length)) === 0)
    assert.equal(await ben.locator('.body .row .new').count(), 1)
    // Ben adds by typing, and it arrives in Navidrome.
    await ben.keyboard.press('/'); await ben.keyboard.type('tailwind'); await ben.keyboard.press('Enter')
    await until('there', () => mine.songs.at(-1)!.title === 'Tailwind'); await until('here', async () => (await titles(ben)).at(-1) === 'Tailwind')
    await ben.keyboard.press('Escape'); await ben.keyboard.press('Escape')
    // Nobody else's songs go.
    await ben.locator('.body .row-main').first().click({ button: 'right' }); await ben.getByRole('menuitem', { name: 'Remove', exact: true }).click(); await ben.getByText('Only Demo can take that out').first().waitFor()
    assert.equal(mine.songs.length, n + 2)
    await look(demo); await until('in the owner\'s page', async () => (await titles(demo)).at(-1) === 'Tailwind')
    await until('with a name on it', async () => (await demo.locator('.body .row-main').last().getAttribute('aria-label'))!.includes('added by Ben'))
    await ben.locator('.body .row-main').last().click({ button: 'right' }); await ben.getByRole('menuitem', { name: 'Remove', exact: true }).click(); await until('gone', () => mine.songs.length === n + 1)
    // Leaving touches only his side. A copy is his own.
    await ben.getByRole('button', { name: 'Shared by Demo' }).click(); await ben.getByRole('button', { name: 'Remove from my playlists' }).click(); await ben.getByRole('button', { name: /^Keep a copy/ }).click()
    await until('a copy', () => d.mock.lists.some((l) => l.owner === 'ben' && l.name === mine.name && l.songs.length === n + 1)); assert.equal(mine.songs.length, n + 1)
    await until('no longer shared', () => ben.evaluate(async () => (await (await fetch('shares')).json()).theirs.length === 0))
    // And the owner can end it.
    await look(demo); await demo.getByRole('button', { name: 'Share', exact: true }).click(); await demo.getByRole('button', { name: 'Share with Ben' }).click(); await demo.getByText('Shared with Ben').waitFor()
    await look(ben); await go(ben, '/playlists'); await ben.getByRole('heading', { name: 'Shared with you' }).waitFor()
    await demo.getByRole('button', { name: 'Sharing' }).click(); await demo.getByRole('button', { name: 'Change what Ben can do' }).click(); await demo.getByRole('button', { name: 'Stop sharing with Ben' }).click()
    await until('over', async () => !(await demo.getByText('Shared with Ben').count())); await look(ben); await until('gone for Ben', async () => !(await ben.getByRole('heading', { name: 'Shared with you' }).count()))
  } finally {
    mine.songs = before; for (const l of d.mock.lists.filter((x) => x.owner === 'ben')) d.mock.lists.splice(d.mock.lists.indexOf(l), 1)
    await ben.context().close(); await demo.context().close()
  }
})

check('behind a proxy that signs people in, nobody types a password', async () => {
  const f = await startFront({ port: port - 1 }), c = await b.newContext(), p = await c.newPage()
  try {
    // The mock knows the name only once its own page was opened, so this is a first visit.
    await p.goto(f.url); await p.waitForSelector('.app')
    await go(p, '/playlist/pl-1'); await p.locator('.body .row').first().dblclick()
    await p.waitForFunction(() => { const w = (window as never as Win).needle.player; return w.playing.value && w.time.value > 0.3 })
    await go(p, '/playlist/pl-2'); await p.locator('.line input').click(); await p.keyboard.type('tailwind'); await p.keyboard.press('Enter')
    await until('saved', () => f.mock.lists.find((l) => l.id === 'pl-2')!.songs.some((s) => s.title === 'Tailwind'))
    assert.ok(await p.evaluate(() => [...document.images].some((i) => i.src.includes('/rest/getCoverArt') && i.naturalWidth > 0)), 'no covers')
    await go(p, '/settings'); await p.getByRole('link', { name: 'Open Navidrome' }).waitFor()
    assert.equal(await p.getByRole('button', { name: 'Sign out' }).count(), 0)
    assert.deepEqual(await c.cookies(), [])
  } finally { await c.close(); await f.stop() }
  const nobody = await startFront({ name: '', port: port - 1 }), d2 = await b.newContext(), q = await d2.newPage()
  try { await q.goto(nobody.url); await q.getByText("Navidrome doesn't know you.").waitFor(); assert.equal(await q.locator('input').count(), 0) } finally { await d2.close(); await nobody.stop() }
})

check('one browser controls needle in another one', async () => {
  type Inner = { needle: { player: { own: unknown; playing: { value: boolean }; time: { value: number }; song: { title: string } | null; elements: HTMLAudioElement[] }; queue: { value: { current: { song: string } | null } } } }
  const sounds = (p: Page) => p.evaluate(() => (window as never as Inner).needle.player.elements.some((e) => !e.paused && e.currentTime > 0))
  const place = (p: Page) => p.evaluate(() => (window as never as Inner).needle.player.time.value)
  const tv = await open(), me = await open('laptop', '/playlist/pl-1')
  await go(tv, '/playlist/pl-2'); await tv.locator('.body .row').first().dblclick()
  await until('the first one plays', () => sounds(tv))
  const strip = me.locator('.elsewhere'); await strip.getByText('Plays in').waitFor()
  await strip.getByRole('button').click()
  // What's shown now is the other one's queue, and nothing sounds here.
  await until('the same queue', async () => JSON.stringify(await queue(me)) === JSON.stringify(await queue(tv)))
  assert.ok(Math.abs((await place(me)) - (await place(tv))) < 1, 'another place in the song')
  await me.getByRole('button', { name: 'Pause' }).first().click(); await until('paused there', async () => !(await sounds(tv)))
  await me.getByRole('button', { name: 'Play', exact: true }).first().click(); await until('plays there', () => sounds(tv))
  await me.locator('.body .row').nth(1).dblclick()
  await until('another playlist there', async () => (await queue(tv)).now === (await queue(me)).now && (await queue(tv)).rest.length === (await queue(me)).rest.length && await sounds(tv))
  assert.ok(!(await sounds(me)), 'it sounds here as well')
  // Adding, moving and taking back work on the other one's queue.
  const before = await queue(tv)
  await me.locator('.body .row').nth(3).click({ button: 'right' }); await me.getByRole('menuitem', { name: 'Play next' }).click()
  await until('added there', async () => (await queue(tv)).added.length === 1)
  await me.keyboard.press(`${mod}+z`); await until('taken back there', async () => JSON.stringify(await queue(tv)) === JSON.stringify(before))
  const was = (await queue(tv)).now
  await me.getByRole('button', { name: 'Next song' }).first().click(); await until('skipped there', async () => (await queue(tv)).now === before.rest[0] && (await queue(tv)).now !== was)
  await tv.evaluate(() => (window as never as Win).needle.player.seek(70)); await until('a jump there shows here', async () => (await place(me)) > 69)
  // Everything comes here, at the same second, and stops there.
  await me.getByRole('button', { name: 'Chrome' }).and(me.locator('.where')).click(); await me.getByRole('menuitem', { name: 'Bring the music here' }).click()
  await until('it plays here', () => sounds(me)); await until('and not there', async () => !(await sounds(tv))); await me.waitForTimeout(400)
  assert.ok((await place(me)) > 68, 'it began again')
  assert.deepEqual(await queue(me), await queue(tv))
  // And back: it plays here, so picking a quiet device takes it along. When that one goes, this page is its own again.
  await me.getByRole('button', { name: 'Play on another device' }).first().click()
  const other = me.getByRole('menuitemradio').nth(1); assert.match(await other.innerText(), /Paused/); await other.click()
  await until('it plays there again', () => sounds(tv)); assert.ok(!(await sounds(me)))
  await tv.context().close()
  await me.getByText('is gone. Back to this browser').first().waitFor({ timeout: 12_000 }); assert.ok(!(await sounds(me)))
  await me.context().close()
})

check('a playlist is made with the keyboard alone', async () => {
  const p = await open()
  await p.keyboard.press('Tab')
  await p.getByRole('button', { name: 'New playlist' }).focus(); await p.keyboard.press('Enter')
  await p.keyboard.type('Rain on tin'); await p.keyboard.press('Enter')
  await p.waitForFunction(() => document.activeElement?.closest('.line'))
  await p.keyboard.type('puddle'); await p.keyboard.press('Enter')
  await p.keyboard.type('tailwind'); await p.keyboard.press('Enter')
  await p.keyboard.type('paper harb'); await p.keyboard.press('Enter'); await p.keyboard.press('Enter')
  assert.deepEqual((await titles(p)).slice(0, 3), ['Puddle Atlas', 'Tailwind', 'Paper Harbour'])
  assert.equal((await titles(p)).length, 4)
  assert.ok((await p.locator('.line-says').innerText()).startsWith('Added as number 4'))
  await p.keyboard.press(`${mod}+z`)
  assert.ok(await p.evaluate(() => document.activeElement?.closest('.line')), 'the line lost the keyboard')
  await until('undone', async () => (await titles(p)).length === 3)
  await until('on the server', () => d.mock.lists.some((l) => l.name === 'Rain on tin' && l.songs.length === 3))
  await until('its address', () => p.url().includes('/playlist/pl-'))
  // Adding a song that's in already takes a second word.
  await p.keyboard.press(`${mod}+a`); await p.keyboard.type('puddle'); await p.keyboard.press('Enter')
  assert.equal(await p.locator('.line-says').innerText(), 'Already in, number 1')
  await p.getByRole('button', { name: 'Add again' }).click()
  await until('twice', async () => (await titles(p)).length === 4)
  await p.context().close()
})

check('the list stands still while results appear', async () => {
  for (const id of ['pl-2', 'pl-1']) {
    const p = await open('laptop', `/playlist/${id}`)
    await p.locator('.line input').click()
    const place = () => p.evaluate(() => [...document.querySelectorAll('.body .row, .line')].map((e) => Math.round(e.getBoundingClientRect().top)).join())
    const before = await place()
    await p.keyboard.type('har'); await p.locator('.hits .row').first().waitFor()
    assert.equal(await place(), before)
    await p.context().close()
  }
})

check('songs are moved with the mouse and the keyboard, removed, and brought back', async () => {
  const p = await open('laptop', '/playlist/pl-3'), rows = p.locator('.body .row'), old = await titles(p)
  const a = (await rows.nth(0).boundingBox())!, c = (await rows.nth(3).boundingBox())!
  await p.mouse.move(a.x + 200, a.y + 20); await p.mouse.down(); await p.mouse.move(a.x + 210, a.y + 60, { steps: 4 }); await p.mouse.move(c.x + 200, c.y + 4, { steps: 6 })
  await p.locator('.drop-line').waitFor(); await p.mouse.up()
  const moved = [old[1], old[2], old[0], old[3], old[4]]
  assert.deepEqual(await titles(p), moved)
  assert.equal((await queue(p)).now, undefined, 'a drag is not a click')
  await rows.nth(4).locator('.row-main').focus(); await p.keyboard.press('Alt+ArrowUp')
  assert.deepEqual(await titles(p), [old[1], old[2], old[0], old[4], old[3]])
  await p.keyboard.press('Delete')
  assert.equal((await titles(p)).length, 4)
  for (let i = 0; i < 3; i++) await p.keyboard.press(`${mod}+z`)
  assert.deepEqual(await titles(p), old)
  await p.keyboard.press('Home'); await p.keyboard.press('Alt+ArrowDown')
  await until('on the server', () => there('pl-3')[1] === old[0])
  // Onto another playlist in the sidebar.
  const to = (await p.locator('.side-list', { hasText: 'Kitchen, loud' }).boundingBox())!, n = there('pl-5').length
  await p.mouse.move(a.x + 200, a.y + 20); await p.mouse.down(); await p.mouse.move(a.x, a.y + 40, { steps: 4 }); await p.mouse.move(to.x + 40, to.y + 12, { steps: 6 }); await p.mouse.up()
  await until('added there', () => there('pl-5').length === n + 1)
  await p.context().close()
})

check('the queue keeps its order, and a found song is an interruption', async () => {
  const p = await open('laptop', '/playlist/pl-1')
  await p.locator('.body .row-main').nth(1).click()
  const rest = (await queue(p)).rest
  const pick = async (row: number, what: string) => { await go(p, '/album/al-1'); await p.locator('.body .row').nth(row).hover(); await p.locator('.body .row .more').nth(row).click(); await p.getByRole('menuitem', { name: what }).click() }
  await pick(1, 'Add to queue'); await pick(2, 'Play next'); await pick(3, 'Play next'); await pick(4, 'Add to queue')
  assert.deepEqual(await queue(p), { now: 'so-15-2', added: ['so-1-4', 'so-1-3', 'so-1-2', 'so-1-5'], rest })
  await p.keyboard.press(`${mod}+k`); await p.keyboard.type('sorghum'); await p.locator('.hits .row').first().click()
  assert.deepEqual(await queue(p), { now: 'so-3-7', added: ['so-1-4', 'so-1-3', 'so-1-2', 'so-1-5'], rest })
  await until('it sounds', () => p.evaluate(() => (window as never as Win).needle.player.time.value > 0.3))
  await p.evaluate(() => (window as never as Win).needle.player.seek(9999))
  await until('the queue goes on', async () => (await queue(p)).now === 'so-1-4')
  await p.locator('.text-button', { hasText: 'Clear' }).click(); assert.equal((await queue(p)).added.length, 0)
  assert.equal(await p.getByRole('button', { name: 'Undo' }).count(), 1)
  await p.getByRole('button', { name: 'Undo' }).click(); assert.equal((await queue(p)).added.length, 3)
  await p.reload(); await p.waitForSelector('.column-now')
  assert.deepEqual(await queue(p), { now: 'so-1-4', added: ['so-1-3', 'so-1-2', 'so-1-5'], rest })
  await p.context().close()
})

check('playlists of other people stay out, and stay as they are', async () => {
  const l = d.mock.lists.find((x) => x.name === 'Kitchen, loud')!, before = [...l.songs], p = await open()
  const shown = () => p.getByText('Kitchen, loud').count()
  await until('it shows', async () => await shown() > 0)
  l.owner = 'other'
  try {
    // The browser still has it from before.
    await p.reload(); await p.getByText('Drive to the coast').first().waitFor()
    await until('it goes', async () => await shown() === 0)
    await p.reload(); await p.getByText('Drive to the coast').first().waitFor(); await new Promise((r) => setTimeout(r, 1500))
    assert.equal(await shown(), 0)
    assert.ok(d.mock.lists.includes(l)); assert.deepEqual(l.songs, before)
  } finally { l.owner = 'demo'; await p.context().close() }
})

check('the playlists page: the last four, favorites, and the rest in the order chosen', async () => {
  const p = await open()
  for (const i of [1, 2, 3, 4, 5]) { await go(p, `/playlist/pl-${i}`); await p.getByRole('button', { name: 'Play', exact: true }).first().click(); await until('it plays', async () => (await p.evaluate(() => (window as never as Win).needle.player.playing.value))) }
  await go(p, '/playlists')
  const rows = p.locator('.played-row .title'), tiles = () => p.locator('.tiles .tile-title').allInnerTexts()
  assert.deepEqual((await rows.allInnerTexts()).map((t) => t.trim()), ['Kitchen, loud', 'Trains, boats, lifts', 'Things to play for Dad', 'Sunday morning, slowly'])
  await p.locator('.hero', { hasText: 'Favorites' }).getByRole('button', { name: 'Play Favorites' }).waitFor()
  assert.deepEqual(await tiles(), ['Added this year', 'Drive to the coast'])
  await p.getByLabel('Sort by').selectOption('played'); assert.deepEqual(await tiles(), ['Drive to the coast', 'Added this year'])
  await p.reload(); await p.locator('.tiles').waitFor(); assert.deepEqual(await tiles(), ['Drive to the coast', 'Added this year'])
  await p.getByRole('button', { name: 'Play Sunday morning, slowly' }).click()
  await until('it moves to the top', async () => (await rows.first().innerText()).trim() === 'Sunday morning, slowly')
  await p.context().close()
  // A phone shows one pair and the beginning of the next.
  const f = await open('phone')
  for (const i of [1, 2, 3, 4]) { await go(f, `/playlist/pl-${i}`); await f.getByRole('button', { name: 'Play', exact: true }).first().click(); await until('it plays', () => f.evaluate(() => (window as never as Win).needle.player.playing.value)) }
  await go(f, '/playlists'); const boxes = await Promise.all([0, 1, 2, 3].map(async (i) => (await f.locator('.played-row').nth(i).boundingBox())!)), wide = f.viewportSize()!.width
  assert.ok(boxes[1]!.y > boxes[0]!.y && boxes[2]!.y === boxes[0]!.y && boxes[2]!.x < wide - 30 && boxes[2]!.x + boxes[2]!.width > wide)
  await f.getByRole('button', { name: 'Play Drive to the coast' }).click()
  await until('the row goes back to its front', () => f.locator('.played').evaluate((e) => e.scrollLeft < 2 && e.textContent!.startsWith('Drive')))
  await f.context().close()
})

check('songs that run into each other', async () => {
  const p = await open('laptop', '/album/al-20')
  await p.evaluate(() => {
    const els = (window as never as Win).needle.player.elements, c = new AudioContext(), s = c.createScriptProcessor(4096, 1, 1), heard: number[] = []
    for (const e of els) c.createMediaElementSource(e).connect(s)
    s.onaudioprocess = (e) => { heard.push(...e.inputBuffer.getChannelData(0)) }
    s.connect(c.destination); void c.resume()
    Object.assign(window, { heard, rate: c.sampleRate })
  })
  await p.locator('.body .row-main').first().click()
  await until('the third song', async () => (await queue(p)).now === 'so-20-3', 25000); await p.waitForTimeout(700)
  console.log('    lead:', await p.evaluate(() => (window as never as { needle: { player: { lead: number } } }).needle.player.lead.toFixed(3)))
  const found = await p.evaluate(() => {
    const { heard, rate } = window as never as { heard: number[]; rate: number }, out: { ms: number; at: number; what: string }[] = []
    const start = heard.findIndex((v) => Math.abs(v) > 0.01), usual = heard.slice(start + rate, start + rate * 4).reduce((a, v) => Math.max(a, Math.abs(v)), 0)
    // The tone is never exactly nothing for longer than a sample, so a run of zeros is a gap.
    for (let i = start, zeros = 0; i < heard.length; i++) { if (heard[i] === 0) { zeros++; continue } if (zeros > 8) out.push({ ms: (zeros / rate) * 1000, at: (i - start) / rate, what: 'silence' }); zeros = 0 }
    let loud = 0, since = 0
    for (let i = start; i < heard.length; i++) { if (Math.abs(heard[i]!) > usual * 1.02) { if (!loud) since = i; loud = i } else if (loud && i - loud > rate / 50) { out.push({ ms: ((loud - since) / rate) * 1000, at: (since - start) / rate, what: 'both at once' }); loud = 0 } }
    return out
  })
  console.log(`    joins: ${found.length ? found.map((f) => `${f.ms.toFixed(1)} ms of ${f.what} at ${f.at.toFixed(2)} s`).join('; ') : 'nothing found'}`)
  // In WebKit the recording itself, through Web Audio, holds the second element up. There the numbers are only printed.
  if (!isWebKit) assert.ok(found.every((f) => f.ms < 60))
  await p.context().close()
})

check('a file the browser refuses is converted, and says so', async () => {
  const p = await open('laptop', '/album/al-19')
  await p.locator('.body .row-main').first().click()
  await p.getByRole('button', { name: 'Opus, 192 kbit/s, converted from WMA' }).waitFor()
  await until('it sounds', () => p.evaluate(() => (window as never as Win).needle.player.time.value > 0.3))
  await p.evaluate(() => (window as never as Win).needle.player.seek(60))
  await until('it goes on from there', () => p.evaluate(() => { const t = (window as never as Win).needle.player.time.value; return t > 60.2 && t < 66 }))
  await p.context().close()
})

check('the server is gone for a while', async () => {
  const p = await open('laptop', '/playlist/pl-4'), n = there('pl-4').length
  await d.mock.close()
  await p.locator('.line input').click(); await p.keyboard.type('gangway'); await p.keyboard.press('Enter')
  await p.getByText("1 playlist will be sent when it's back").waitFor()
  await p.reload(); await p.waitForSelector('.body .row'); assert.equal((await titles(p)).length, n + 1)
  d.mock = await startMock({ port: port + 1 })
  await until('sent', () => there('pl-4').at(-1) === 'Gangway', 20000)
  await p.context().close()
})

check('deleting can be taken back for a few seconds', async () => {
  const p = await open('laptop', '/playlist/pl-5')
  const remove = async () => { await p.getByRole('button', { name: 'More for Kitchen, loud' }).click(); await p.getByRole('menuitem', { name: 'Delete' }).click() }
  await remove(); assert.equal(await p.locator('.side-list', { hasText: 'Kitchen' }).count(), 0)
  await p.getByRole('button', { name: 'Undo' }).click(); await p.locator('.side-list', { hasText: 'Kitchen' }).click()
  await remove(); await until('gone there too', () => !d.mock.lists.some((l) => l.id === 'pl-5'), 14000)
  await p.context().close()
})

check('hearts and ratings reach the server, and come from it', async () => {
  const p = await open('laptop', '/playlist/pl-3'), id = 'so-3-2', starred = (x = id) => d.mock.stars.has(x)
  await p.locator('.body .row-main').first().click(); const now = (await queue(p)).now!
  assert.equal(starred(now), false)
  const heart = p.locator('.column .heart')
  await heart.click(); assert.equal(await heart.getAttribute('aria-pressed'), 'true'); await until('starred', () => starred(now))
  await p.locator('.body .row').first().hover(); await p.locator('.body .row .more').first().click(); await p.getByRole('menuitem', { name: 'Rating' }).click(); await p.getByRole('menuitemradio', { name: '4 stars' }).click()
  await until('rated', () => d.mock.ratings.get(now) === 4)
  // Given on another device in the meantime: it's there after coming back to the page.
  await go(p, '/favorites'); const before = (await titles(p)).length; assert.equal((await titles(p))[0], await p.locator('.column .big-title').innerText())
  d.mock.stars.set('so-13-1', new Date(Date.now() + 1000).toISOString())
  await p.evaluate(() => { window.dispatchEvent(new Event('online')) })
  await until('the other one', async () => (await titles(p)).length === before + 1)
  await p.locator('.body .row-main').nth(1).focus(); await p.keyboard.press('Delete'); await until('taken back', () => !starred(now))
  await p.reload(); await p.waitForSelector('.body .row'); assert.equal((await titles(p)).length, before)
  await p.context().close()
})

check('suggesting less, never and again', async () => {
  const p = await open('laptop', '/'), song = p.locator('.shelf', { hasText: 'Picked for today' }).locator('.small-song').first()
  await song.waitFor(); const name = await song.locator('.title').innerText(), pic = (n: string) => process.env.PICTURES ? p.screenshot({ path: `${process.env.PICTURES}/web-${n}.png` }) : null
  const steer = async (what: string) => { await song.click({ button: 'right' }); await p.getByRole('menuitem', { name: 'Suggest' }).click(); await pic(what === 'Never' ? 'menu' : 'less'); await p.getByRole('menuitem', { name: `This song: ${what}` }).click() }
  await steer('Never'); await until('one star', () => [...d.mock.ratings.values()].includes(1)); await until('gone from the picks', async () => (await song.locator('.title').innerText()) !== name)
  const id = [...d.mock.ratings].find(([, n]) => n === 1)![0]
  await pic('home'); await go(p, '/artist/' + d.mock.artistOf('so-1-1')); await p.getByRole('button', { name: /^Suggest .* more or less$/ }).click(); await pic('artist')
  await p.getByRole('menuitem', { name: ': Less often' }).click(); await until('the artist too', () => d.mock.ratings.get(d.mock.artistOf('so-1-1')) === 2)
  await go(p, '/settings'); const back = p.getByRole('button', { name: `Suggest ${name} again` }); await back.scrollIntoViewIfNeeded(); await pic('settings')
  await back.click(); await until('taken back', () => !d.mock.ratings.has(id)); assert.equal(await back.count(), 0)
  await p.context().close()
})

check('a play counts once it was heard for half its length, and only once', async () => {
  const p = await open('laptop', '/album/al-20'), n = d.mock.plays.length, began = Date.now()
  await p.locator('.body .row-main').first().click()
  await until('counted', () => d.mock.plays.length > n, 9000)
  assert.equal(d.mock.plays[n]!.id, 'so-20-1'); assert.ok(d.mock.plays[n]!.time >= began - 1000 && d.mock.plays[n]!.time < Date.now() - 2000, 'the time it began')
  // Jumping to the end isn't listening.
  await until('the second', async () => (await queue(p)).now === 'so-20-2', 9000)
  await p.evaluate(() => { const w = (window as never as Win).needle.player; w.seek(5) }); await until('the third', async () => (await queue(p)).now === 'so-20-3')
  await p.waitForTimeout(1200); assert.deepEqual(d.mock.plays.slice(n).map((x) => x.id), ['so-20-1'])
  await p.locator('.transport .play').first().click(); await go(p, '/'); await p.getByRole('heading', { name: 'Played lately' }).waitFor()
  await p.context().close()
})

check('songs are picked for today and stay the same after a restart', async () => {
  const p = await open(), picked = () => p.getByRole('group', { name: 'Picked for today' }).locator('.title').allInnerTexts()
  await until('picked', async () => (await picked()).length > 15)
  const all = await picked(); assert.equal(new Set(all).size, all.length)
  await p.reload(); await p.waitForSelector('.app'); await until('again', async () => (await picked()).length > 0); assert.deepEqual(await picked(), all)
  await p.getByRole('button', { name: 'Play Picked for today' }).click(); assert.equal((await queue(p)).rest.length, all.length - 1)
  await p.context().close()
})

check('a wide cover shows its middle, sharp and square', async () => {
  const p = await open('laptop', '/album/al-18'), img = p.locator('.sleeve img')
  await until('a larger one', () => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalHeight >= 478 && i.naturalWidth > i.naturalHeight))
  assert.ok(await img.evaluate((i) => { const r = i.getBoundingClientRect(); return Math.abs(r.width - r.height) < 1 && getComputedStyle(i).objectFit === 'cover' }))
  // The bars beside the picture are black, the sleeve is red.
  const [r, g] = await p.locator('.sleeve-head').evaluate((e) => getComputedStyle(e).backgroundImage.match(/\d+/g)!.map(Number)); assert.ok(r! > 100 && r! > g!, `the head is ${r} ${g}`)
  await p.context().close()
})

check('the bar makes room and can be put away', async () => {
  const p = await open('phone', '/playlist/pl-1'), mini = p.locator('.mini'), box = async () => (await mini.boundingBox())!, scroll = (y: number) => p.evaluate(async (to) => { const el = document.querySelector('.scroll')!, from = el.scrollTop; for (let i = 1; i <= 8; i++) { el.scrollTop = from + ((to - from) * i) / 8; await new Promise((r) => setTimeout(r, 60)) } }, y)
  await p.getByRole('button', { name: 'Play', exact: true }).first().click(); await mini.waitFor(); const wide = (await box()).width
  await scroll(600); await until('folded', async () => (await box()).width < wide - 80); await p.waitForTimeout(350)
  const left = (await p.locator('.tabs a.left').boundingBox())!, right = (await p.locator('.tabs a').last().boundingBox())!, b = await box()
  assert.ok(left.x + left.width <= b.x && b.x + b.width <= right.x && Math.abs(left.y - b.y) < 3, 'one row')
  // At the end it neither covers the last song nor flickers.
  await scroll(99999); await p.waitForTimeout(500); assert.equal(await p.locator('.app.folded').count(), 1)
  assert.ok(await p.evaluate(() => { const r = [...document.querySelectorAll('.body .row')].at(-1)!.getBoundingClientRect(); return r.bottom <= document.querySelector('.mini')!.getBoundingClientRect().top }), 'the last song is covered')
  await p.locator('.tabs a.left').click(); await until('open again', async () => (await box()).width === wide); assert.ok(p.url().includes('playlist/pl-1'), 'it only opens the tabs')
  await scroll(400); await until('open on the way up', async () => (await box()).width === wide)
  const pull = async () => { await p.waitForTimeout(350); const m = await box(), x = m.x + 90, y = m.y + 20; await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x, y + 40, { steps: 4 }); await p.mouse.move(x, y + 90, { steps: 4 }); await p.mouse.up() }
  await pull(); await p.locator('.line-says', { hasText: 'It stays while music plays' }).waitFor(); assert.ok(await mini.isVisible())
  await mini.getByRole('button', { name: 'Pause' }).click(); const was = await queue(p)
  await pull(); await mini.waitFor({ state: 'detached' }); assert.equal(await p.locator('.player').count(), 0, 'it opened the player'); await p.getByRole('button', { name: 'Undo' }).click(); await mini.waitFor()
  await pull(); await mini.waitFor({ state: 'detached' }); await p.reload(); await p.locator('.tabs').waitFor(); assert.equal(await mini.count(), 0, 'it stays away')
  assert.deepEqual(await queue(p), was, 'the queue changed'); await go(p, '/'); await p.locator('.put-away').getByRole('button', { name: 'Go on' }).click(); await mini.waitFor(); assert.equal(await p.locator('.put-away').count(), 0)
  await p.context().close()
})

check('a touch adds, a long press drags, and a swipe scrolls', async () => {
  const p = await open('phone', '/playlist/pl-2')
  await p.locator('.line input').tap(); await p.keyboard.type('dynamo'); await p.locator('.hits .chip').first().tap()
  await until('added', () => there('pl-2').at(-1) === 'Dynamo')
  // Real touches, through a protocol only Chromium has.
  if (isWebKit) { await p.context().close(); return }
  const c = await p.context().newCDPSession(p), touch = (type: string, x: number, y: number) => c.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  await p.evaluate(() => { (document.activeElement as HTMLElement).blur(); location.hash = '/playlist/pl-1' }); await p.waitForTimeout(400)
  const top = () => p.evaluate(() => document.querySelector('.scroll')!.scrollTop), row = p.locator('.body .row'), old = await titles(p)
  let r = (await row.nth(1).boundingBox())!
  await touch('touchStart', 150, r.y + 20); for (let i = 1; i <= 8; i++) await touch('touchMove', 150, r.y + 20 - i * 25); await touch('touchEnd', 0, 0)
  await until('scrolled', async () => (await top()) > 100); await p.waitForTimeout(600)
  assert.deepEqual(await titles(p).then((t) => t.slice(0, 3)), old.slice(0, 3)); assert.equal((await queue(p)).now, undefined)
  const still = await top(); r = (await row.nth(2).boundingBox())!
  await touch('touchStart', 150, r.y + 20); await p.waitForTimeout(500); for (let i = 1; i <= 8; i++) await touch('touchMove', 150, r.y + 20 + i * 16)
  await p.locator('.drop-line').waitFor(); await touch('touchEnd', 0, 0)
  await until('moved', async () => (await titles(p))[2] === old[3]); assert.equal(await top(), still); assert.equal((await queue(p)).now, undefined)
  await p.context().close()
})

const describe = async (p: Page, words: string) => { await go(p, '/describe'); await p.locator('.asking textarea').fill(words); await p.keyboard.press('Enter') }
const written = (p: Page) => p.locator('.prose:not(.busy) textarea').waitFor()
const news = (p: Page, text: string | RegExp) => p.locator('.line-news', { hasText: text }).waitFor()
/** Seen without scrolling. */
const inSight = (p: Page, sel: string) => p.locator(sel).evaluate((e) => { const r = e.getBoundingClientRect(), x = document.elementFromPoint(r.x + 8, r.y + r.height / 2); return r.top >= 0 && r.bottom <= innerHeight && e.contains(x) })

check('a playlist from a description, changed in words, taken back and saved', async () => {
  const p = await open('laptop'), lists = d.mock.lists.length, z = `${mod}+z`
  await p.keyboard.press('d'); await p.getByRole('heading', { name: 'Describe a playlist' }).waitFor()
  await p.keyboard.type('a slow sunday'); await p.keyboard.press('Shift+Enter'); await p.keyboard.type('with harps')
  await p.reload(); await p.locator('.asking textarea').waitFor(); assert.equal(await p.locator('.asking textarea').inputValue(), 'a slow sunday\nwith harps', 'typed words survive')
  await p.keyboard.press('Enter'); await p.locator('.row').nth(2).waitFor()
  // It plays from the first songs on, and the rest follows while it's being written.
  await p.getByRole('button', { name: 'Play', exact: true }).first().click(); await written(p)
  const first = await titles(p); await p.getByText(/^22 songs/).first().waitFor(); await p.getByRole('heading', { name: 'Slow Afternoon', exact: true }).waitFor(); await news(p, /^Done · 22 songs · /)
  assert.ok(await inSight(p, '.sleeve-names .lacks'), 'what the library lacks stands in the head')
  await until('the queue has all of it', async () => { const q = await queue(p); return !!q.now && q.rest.length === 21 })
  assert.equal(d.mock.lists.length, lists, 'nothing is saved yet')
  await p.locator('.prose textarea').fill('less loud'); await p.keyboard.press('Enter'); await news(p, 'Swaps the loud ones for quieter songs. 4 added, 4 taken out.')
  assert.ok(await p.locator('.row.brought').count() >= 3, 'the new ones are marked'); const second = await titles(p); assert.notDeepEqual(second, first)
  await p.locator('.line-news').getByRole('button', { name: 'Undo' }).click(); await until('as it was', async () => JSON.stringify(await titles(p)) === JSON.stringify(first))
  // The keyboard takes back too, from the blank line.
  // Nothing comes and nothing goes, and it's a change all the same.
  await p.locator('.prose textarea').fill('mix it up'); await p.keyboard.press('Enter'); await news(p, 'The same songs in another order')
  assert.ok(await p.locator('.sleeve-names', { hasText: 'Warm, unhurried' }).count(), 'the head still says what the list is about')
  // Only the rows in sight are in the page, so it's their order that counts.
  const turned = await titles(p), both = first.filter((t) => turned.includes(t)); assert.ok(both.length > 5); assert.deepEqual(turned.filter((t) => first.includes(t)), both.toReversed())
  await p.locator('.line-news').getByRole('button', { name: 'Undo' }).click(); await until('in order again', async () => JSON.stringify(await titles(p)) === JSON.stringify(first))
  await p.locator('.prose textarea').fill('less loud'); await p.keyboard.press('Enter'); await news(p, '4 added'); assert.equal(await p.locator('.prose textarea').inputValue(), ''); await p.locator('.prose textarea').focus()
  await p.keyboard.press(z); await until('as it was again', async () => JSON.stringify(await titles(p)) === JSON.stringify(first))
  await p.locator('.prose textarea').fill('half a wi')
  await p.reload(); await p.locator('.row').first().waitFor(); assert.deepEqual(await titles(p), first, 'a draft survives'); assert.equal(await p.locator('.prose textarea').inputValue(), 'half a wi', 'and what was typed')
  await p.getByRole('button', { name: 'Save' }).click(); await until('saved', () => d.mock.lists.length === lists + 1)
  assert.equal(d.mock.lists.at(-1)!.songs.length, 22); assert.deepEqual(d.mock.lists.at(-1)!.songs.map((s) => s.title).slice(0, first.length), first); assert.match(p.url(), /playlist/)
  await until('the sentence went along', () => d.mock.lists.at(-1)!.comment.startsWith('Warm, unhurried songs')); await p.locator('.sleeve-names .by', { hasText: 'Warm, unhurried' }).waitFor()
  // What goes out is what's in the library, and nothing about the person.
  const sent = JSON.stringify(d.gateway!.asked); assert.ok(!/demo|starred|playCount|rating/i.test(sent), 'nothing about the person')
  await describe(p, 'another slow one'); await written(p); await p.keyboard.press(`${mod}+s`); await until('a second one', () => d.mock.lists.length === lists + 2)
  assert.equal(d.mock.lists.at(-1)!.name, 'Slow Afternoon 2')
  // A saved one has the pencil in its line, and changing it goes into the same list.
  const id = d.mock.lists.at(-1)!.id; await until('it has its id', () => p.url().includes(id))
  await p.getByRole('button', { name: 'Change in words' }).click(); await p.getByText('No changes yet').waitFor(); await p.keyboard.type('less loud'); await p.keyboard.press('Enter'); await news(p, '4 added, 4 taken out'); await p.getByText('Changes not saved').waitFor()
  const now = await titles(p); await p.getByRole('button', { name: 'Save' }).click(); await until('the same list changed', () => JSON.stringify(d.mock.lists.at(-1)!.songs.map((s) => s.title).slice(0, now.length)) === JSON.stringify(now)); assert.equal(d.mock.lists.length, lists + 2)
  await p.getByRole('button', { name: 'Change in words' }).click(); await p.getByText('No changes yet').waitFor(); await p.goBack(); await until('one that was only looked at leaves nothing', async () => !(await p.locator('.side-draft small').count()))
  await p.context().close()
})

check('describing goes wrong in every way, and the words stay', async () => {
  const p = await open('laptop'), g = d.gateway!, words = () => p.locator('.asking textarea').inputValue()
  for (const [trouble, text] of [['budget', /budget for this is used up/], [529, /busy|can't be reached|didn't work/], [500, /can't be reached|didn't work/], [400, /didn't work|can't be reached/]] as const) {
    g.trouble = trouble; await describe(p, `slow ${trouble}`); await p.locator('.asking .error').filter({ hasText: text }).waitFor(); assert.equal(await words(), `slow ${trouble}`); g.trouble = null
    await go(p, '/')
  }
  await describe(p, 'nothing at all'); await p.locator('.asking .error').filter({ hasText: 'Nothing in your library fits that.' }).waitFor()
  await p.locator('.asking textarea').fill('slow again'); await p.keyboard.press('Enter'); await p.getByRole('button', { name: 'Stop' }).click(); await p.locator('.asking textarea').waitFor(); assert.equal(await words(), 'slow again')
  await p.keyboard.press('Enter'); await p.locator('.row').nth(3).waitFor(); await p.getByRole('button', { name: 'Stop' }).click(); await news(p, /^Stopped at \d+ songs?/)
  const kept = await p.locator('.row').count(), line = p.locator('.prose textarea')
  for (const [trouble, text] of [[500, "That change didn't go through."], ['budget', 'The budget for this is used up for now, so nothing changed.']] as const) {
    g.trouble = trouble; await line.fill('warmer'); await p.keyboard.press('Enter'); await news(p, text); assert.equal(await line.inputValue(), 'warmer'); assert.equal(await p.locator('.row').count(), kept); g.trouble = null
  }
  await p.context().close()
})

check('a playlist that breaks off says so where it is seen, and goes on', async () => {
  for (const size of ['laptop', 'phone'] as const) {
    const p = await open(size), g = d.gateway!, many = async (n: number) => until(`${n} songs`, async () => !!await p.locator('.meta', { hasText: new RegExp(`^${n} songs`) }).count())
    g.breaks = 10; await describe(p, 'slow and broken'); await news(p, "It broke off at 8 songs. They're kept."); assert.ok(await inSight(p, '.line-news'), `${size}: in sight`)
    await p.getByRole('button', { name: 'Go on' }).click(); await news(p, /^Done · 22 songs/); assert.ok(await inSight(p, '.line-news'), `${size}: the end too`)
    await describe(p, 'loaded again'); await p.locator('.row').nth(4).waitFor(); await p.reload(); await news(p, /^It broke off at \d+ songs/); assert.ok(await inSight(p, '.line-news'), `${size}: after loading again`)
    await p.getByRole('button', { name: 'Go on' }).click(); await many(22)
    // A change that broke off in the middle is kept as well.
    g.breaks = 4; await p.locator('.prose textarea').fill('less loud'); await p.locator('.prose textarea').press('Enter'); await news(p, 'That change broke off. So far:')
    await p.context().close()
  }
})

check('several drafts at once, and one that finishes elsewhere says so', async () => {
  const p = await open('laptop'), drafts = p.locator('.side-draft small')
  await describe(p, 'the first'); await p.locator('.row').first().waitFor(); await go(p, '/'); await p.locator('.toast', { hasText: 'Slow Afternoon is ready, 22 songs' }).getByRole('button', { name: 'Open' }).click(); await p.locator('.row').first().waitFor()
  await describe(p, 'the second'); await written(p); assert.equal(await drafts.count(), 2)
  await go(p, '/playlist/pl-1'); await p.getByRole('button', { name: 'Change in words' }).click(); await p.keyboard.type('less loud'); await p.keyboard.press('Enter'); await news(p, '4 added'); assert.equal(await drafts.count(), 3)
  await p.reload(); await p.locator('.row').first().waitFor(); assert.equal(await drafts.count(), 3, 'all of them survive')
  await p.getByRole('button', { name: /^More for/ }).first().click(); await p.getByText('Discard draft').click(); await p.waitForTimeout(150); assert.equal(await drafts.count(), 2)
  await p.keyboard.press(`${mod}+z`); await until('it is back', async () => (await drafts.count()) === 3)
  await p.context().close()
})

check('a playlist that is not saved is never far away', async () => {
  for (const size of ['laptop', 'phone'] as const) {
    const p = await open(size), lists = d.mock.lists.length, kept = p.locator('.toast.kept'), card = p.locator('.unsaved-card'), rows = p.locator('.unsaved li')
    assert.equal(await card.count(), 0); await describe(p, 'the first'); await written(p)
    // Going somewhere that doesn't show it says once where it stays.
    await go(p, '/library'); await kept.getByText('Not saved, kept in Playlists').waitFor(); assert.ok(await inSight(p, '.toast.kept .chip'), `${size}: the button`)
    await kept.locator('a').click(); await p.locator('.row').first().waitFor(); await go(p, '/albums'); await p.waitForTimeout(150); assert.equal(await kept.count(), 0, `${size}: only once`)
    assert.ok((await p.locator(size === 'laptop' ? '.side-draft > .cover' : '.tabs .dot').first().boundingBox())!.width < 40, `${size}: small in its place`)
    // Home, the playlists and the field for the next one all have it, also after loading again.
    await go(p, '/'); await p.reload(); await card.getByText('Slow Afternoon').waitFor(); await card.getByText(/^22 songs · /).waitFor(); assert.ok(await inSight(p, '.unsaved-card .buttons'), `${size}: on Home`)
    await describe(p, 'the second'); await written(p); await go(p, '/'); await p.getByText('1 more not saved').click(); await p.getByRole('heading', { name: 'Your playlists' }).waitFor(); assert.equal(await rows.count(), 2)
    if (size === 'phone') assert.equal(await p.locator('.tabs .dot').count(), 1); else assert.equal(await p.locator('.side-draft').count(), 2)
    await go(p, '/describe'); assert.equal(await rows.count(), 2); assert.equal(await p.getByText('For instance').count(), size === 'phone' ? 0 : 1); assert.ok(await inSight(p, '.unsaved li:first-child'), `${size}: under the field`)
    await rows.first().getByRole('button', { name: /^Play / }).click(); await until('it plays', async () => !!(await queue(p)).now)
    // It's saved from where it stands, and that leads to it.
    await go(p, '/playlists'); await rows.first().getByRole('button', { name: /^Save / }).click(); await until('saved', () => d.mock.lists.length === lists + 1); assert.equal(await rows.count(), 1); await p.waitForTimeout(150)
    await p.locator('.toast').getByRole('button', { name: 'Open' }).click(); await p.getByRole('heading', { name: 'Slow Afternoon' }).first().waitFor(); assert.match(p.url(), /playlist\//)
    // One that broke off goes on from its row.
    d.gateway!.breaks = 6; await describe(p, 'slow and broken'); await news(p, /^It broke off/); await go(p, '/playlists'); await p.getByText(/^Broke off after \d+ songs$/).first().waitFor(); await rows.first().getByRole('button', { name: /^Go on with/ }).click(); await news(p, /^Done|added/)
    await p.context().close()
  }
})

check('the clock goes on while more is looked for, and the end leaves when somebody scrolls', async () => {
  const p = await open('laptop'), line = p.locator('.line.prose')
  await describe(p, 'for a long drive, 3 hours'); await line.getByText(/^\d+ songs? so far$/).waitFor()
  const at = () => line.locator('.line-says').innerText(), one = await at(); await until('the clock goes on while songs arrive', async () => (await at()) !== one)
  await line.getByText(/^\d+ songs so far · finding more for 3 h$/).waitFor()
  await news(p, /of 3 h/); await p.mouse.move(500, 400); await p.mouse.wheel(0, 200); await p.waitForTimeout(150); assert.equal(await p.getByRole('button', { name: 'Go on' }).count(), 1, 'what is left to do stays')
  await describe(p, 'a short one')
  await news(p, /^Done · \d+ songs · /)
  await p.mouse.move(500, 400); await p.mouse.wheel(0, 200); await until('it is gone', async () => !(await p.locator('.line-news').count()))
  await p.reload(); await p.locator('.row').first().waitFor(); assert.equal(await p.locator('.line-news').count(), 0)
  await p.context().close()
})

check('a description waits for the one before it and starts by itself', async () => {
  const p = await open('laptop'), lists = d.mock.lists.length, marks = async () => (await p.locator('.side-draft small').allInnerTexts()).join()
  await describe(p, 'the first, 3 hours'); await p.getByText(/songs? so far/).first().waitFor()
  await describe(p, 'the second one'); await p.getByRole('button', { name: 'Make it next' }).waitFor({ state: 'detached' })
  await news(p, /^Starts by itself after/); assert.match(await marks(), /^Next,\d+ songs? so far$/)
  await p.getByRole('button', { name: 'Take back' }).click(); await p.locator('.asking textarea').waitFor(); assert.equal(await p.locator('.asking textarea').inputValue(), 'the second one')
  await p.getByRole('button', { name: 'Make it next' }).click(); await news(p, /^Starts by itself after/)
  await news(p, /^Done · 22 songs/); await until('both are drafts', async () => /^22 songs · [^,]+,\d+ songs · [^,]+$/.test(await marks())); assert.equal(d.mock.lists.length, lists)
  // Right after saving, the draft for a change says nothing of it.
  await p.getByRole('button', { name: 'Save' }).click(); await p.locator('.line-says', { hasText: 'Saved to your playlists' }).waitFor(); await p.getByRole('button', { name: 'Change in words' }).click(); await p.getByText('No changes yet').waitFor(); assert.equal(await p.locator('.line.prose', { hasText: 'Saved to your playlists' }).count(), 0)
  await p.context().close()
})

check('two windows share their drafts, and one is saved only once', async () => {
  const p = await open('laptop'), lists = d.mock.lists.length
  await describe(p, 'for both'); await news(p, /^Done/)
  const q = await p.context().newPage(); await q.goto(p.url()); await q.locator('.row').first().waitFor(); await q.getByRole('button', { name: 'Save' }).waitFor()
  await p.getByRole('button', { name: 'Save' }).click(); await until('saved', () => d.mock.lists.length === lists + 1)
  await q.getByRole('heading', { name: 'This draft is gone' }).waitFor(); assert.equal(await q.getByRole('button', { name: 'Save' }).count(), 0)
  // What's being written in one says so in the other, and can't be saved halfway.
  await go(q, '/playlists'); await describe(p, 'another, 2 hours'); await p.getByText(/songs? so far/).first().waitFor(); await q.locator('.side-draft:not(.side-new)').click(); await news(q, 'Being written in another window.'); assert.ok(await q.getByRole('button', { name: 'Save' }).isDisabled())
  await news(p, /^Done/); await q.locator('.line-news', { hasText: 'another window' }).waitFor({ state: 'detached' }); assert.ok(await q.getByRole('button', { name: 'Save' }).isEnabled())
  await p.context().close()
})

check('without a gateway nothing about describing shows', async () => {
  const alone = await startDemo({ port: port + 4, mockPort: port + 5, build: false })
  try {
    const p = await visit(b, alone.url, 'laptop', false)
    for (const at of ['/', '/playlists', '/new', '/settings']) { await go(p, at); assert.equal(await p.getByText(/describe/i).count(), 0, at) }
    await go(p, '/'); await p.keyboard.press('d'); await p.waitForTimeout(150); assert.ok(!p.url().includes('describe'))
    await p.context().close()
  } finally { await alone.stop() }
})

const axeOn = async (p: Page, where: string) => {
  const found = await p.evaluate(async (src) => {
    const w = window as never as { axe?: { run(o: object): Promise<{ violations: { id: string; help: string; nodes: { html: string; failureSummary: string }[] }[] }> } }
    if (!w.axe) (0, eval)(src)
    return (await w.axe!.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes[0]!.html.slice(0, 160)} ${v.nodes[0]!.failureSummary.split('\n')[1] ?? ''}`)
  }, axe)
  for (const f of found) problems.push(`${where}: ${f}`)
}
check('nothing for axe to find', async () => {
  for (const [size, dark] of [['laptop', false], ['laptop', true], ['phone', false], ['phone', true], ['tablet', false]] as const) {
    const p = await visit(b, d.url, size, dark)
    await go(p, '/playlist/pl-1'); await p.locator('.body .row-main').nth(2).click()
    await go(p, '/describe'); await p.locator('.asking').waitFor(); await axeOn(p, `${size}${dark ? ' dark' : ''} the field`)
    for (const h of ['/', '/playlist/pl-1', '/playlist/pl-2', '/album/al-4', '/album/al-9', '/songs', '/albums', '/artists', '/artist/ar-1', '/favorites', '/library', '/playlists', '/queue', '/search', '/settings', '/new', '/describe', '/playing']) {
      await go(p, h)
      if (h === '/search') await p.locator('.line input').fill('har')
      if (h === '/describe' && await p.locator('.asking').count()) { await p.locator('.asking textarea').fill('slow'); await p.keyboard.press('Enter'); await written(p); await p.locator('.prose textarea').fill('quieter'); await p.keyboard.press('Enter'); await news(p, 'taken out') }
      await p.waitForTimeout(350)
      await axeOn(p, `${size}${dark ? ' dark' : ''} ${h}`)
    }
    await p.context().close()
  }
  assert.deepEqual(problems, [])
})
const problems: string[] = []

check('songs that sound alike are asked for once a day', async () => {
  const asked = () => d.mock.calls.filter((c) => c === 'getSonicSimilarTracks').length, before = asked(), p = await open('laptop', '/')
  await until('asked', () => asked() > before); await p.waitForTimeout(700)
  const n = asked(); assert.ok(n - before <= 12, `${n - before} questions`)
  await p.reload(); await p.locator('.small-song').first().waitFor(); await p.waitForTimeout(700)
  assert.equal(asked(), n); await p.context().close()
})
check('search finds songs, artists, albums and playlists, and every list finds in itself', async () => {
  for (const size of ['laptop', 'phone']) {
    const p = await open(size, '/search'), line = p.locator('.line input'), rows = p.locator('.hits .row'), pic = (n: string) => (process.env.PICTURES ? p.screenshot({ path: `${process.env.PICTURES}/find-${size}-${n}.png` }) : null)
    await line.fill('pavo'); await rows.first().waitFor(); assert.match(await rows.first().innerText(), /^Pavo Lindqvarn\s+Artist · 10 songs/); await pic('artist')
    await line.fill('bicycle weather'); await p.locator('.hits .row', { hasText: 'Album · Pavo Lindqvarn' }).waitFor(); assert.equal(await rows.first().locator('.title').innerText(), 'Bicycle Weather'); await pic('album')
    await line.fill('kitchen'); await p.locator('.hits .row', { hasText: 'Playlist ·' }).first().waitFor()
    await line.fill('pavo nima'); await until('together comes first', async () => (await rows.first().innerText()).includes('Together · 4 songs')); await pic('together')
    await line.fill('lindqvran'); await p.getByText('Close to it').first().waitFor(); await pic('close')
    await line.fill('zzzz'); await p.getByText('is called “zzzz”').waitFor()
    // Opening keeps what was typed, and it's offered again.
    await line.fill('pavo'); await rows.first().waitFor(); await line.press('Enter'); await p.locator('h1', { hasText: 'Pavo Lindqvarn' }).waitFor(); await pic('page')
    await p.goBack(); assert.equal(await line.inputValue(), 'pavo'); await line.fill(''); await p.locator('.shelf', { hasText: 'Found lately' }).locator('.small-song', { hasText: 'Pavo Lindqvarn' }).waitFor(); await pic('lately')
    // A song of both stands on both pages, once, and each page names the other.
    for (const [who, other] of [['Pavo Lindqvarn', 'Nima Solterra'], ['Nima Solterra', 'Pavo Lindqvarn']]) {
      await line.fill(who!); await rows.first().waitFor(); await line.press('Enter'); await p.locator('h1', { hasText: who! }).waitFor()
      const tail = p.locator('.row', { hasText: 'Tailwind' }); await until('the row', async () => { await p.evaluate(() => { const s = document.querySelector('.page .scroll')!; s.scrollTop = s.scrollTop + 300 }); return (await tail.count()) > 0 }); assert.equal(await tail.count(), 1); assert.equal(await tail.locator('.artist').innerText(), `with ${other}`); await go(p, '/search')
    }
    await line.fill('teodor'); await rows.first().waitFor(); assert.match(await rows.first().innerText(), /Producer · 2 songs/); await line.press('Enter'); await p.locator('.head .meta', { hasText: 'Produced · 2 songs' }).waitFor()
    // From the song that plays to everybody on it, and to what they have together.
    await go(p, '/search'); await line.fill('dynamo'); await rows.first().waitFor(); await line.press('Enter'); await until('it plays', async () => !!(await queue(p)).now); await go(p, '/playing')
    await p.locator('.player .credit').click(); const menu = p.getByRole('menu'); for (const n of ['Pavo Lindqvarn', 'Nima Solterra', 'Ines Quillfeather']) await menu.getByText(n, { exact: true }).first().waitFor(); await pic('credit')
    await menu.getByRole('menuitem', { name: /Together/ }).first().click(); await p.locator('.together h1', { hasText: 'Pavo Lindqvarn & Nima Solterra' }).waitFor(); assert.equal(await p.locator('.songs').first().locator('.row').count(), 4); await p.getByText('Each alone').waitFor(); assert.equal(await p.getByText('With a third').count(), 0, 'one song of three already says so in its row'); await pic('both')
    await p.locator('.buttons .button.main').click(); await until('the four of them', async () => { const q = await queue(p); return q.rest.length + 1 === 4 && new Set([q.now, ...q.rest]).size === 4 })
    // Each list for itself.
    const find = p.locator('.finder input')
    for (const [at, typed, what] of [['/songs', 'sorghum', '.row'], ['/albums', 'paper', '.tile'], ['/artists', 'ines', '.person']] as const) {
      await go(p, at); await find.fill(typed); await until(`${at} finds ${typed}`, async () => (await p.locator(`.page ${what}`).count()) === 1); await pic(at.slice(1))
      await find.fill('zzzz'); await p.getByText(`Nothing in ${at[1]!.toUpperCase() + at.slice(2)} is called`).waitFor(); await find.fill(typed)
      if (at === '/albums') { await p.locator('.tile a').click(); await p.locator('.sleeve-head').waitFor(); await p.goBack(); assert.equal(await find.inputValue(), 'paper', 'back keeps the words') }
      await p.getByRole('button', { name: /^Search everything for/ }).click(); await line.waitFor(); assert.equal(await line.inputValue(), typed)
      await go(p, at); assert.equal(await find.inputValue(), '', 'a fresh visit has an empty line')
    }
    await p.close()
  }
})
check('only calls that are allowed went out', async () => { assert.deepEqual(d.mock.calls.filter((c) => c.startsWith('UNEXPECTED')), []) })

check('fifty thousand songs', async () => {
  await d.stop(); d = await startDemo({ extra: 50000, build: false })
  const p = await visit(b, d.url, 'laptop', false), t = Date.now()
  await go(p, '/search')
  const ms = await p.evaluate(async () => {
    const i = document.querySelector<HTMLInputElement>('.line input')!, out: number[] = []
    for (const v of ['t', 'ta', 'tai', 'tail', 'tailw', '', 's', 'so', 'the r']) { const t = performance.now(); i.value = v; i.dispatchEvent(new InputEvent('input', { bubbles: true })); await new Promise((r) => requestAnimationFrame(() => setTimeout(r))); out.push(Math.round(performance.now() - t)) }
    return out
  })
  console.log(`    ms per letter until drawn: ${ms.join(', ')}`)
  assert.ok(Math.max(...ms) < 600)
  await go(p, '/songs'); assert.ok((await p.locator('.row').count()) < 60)
  console.log(`    pages after ${Date.now() - t} ms`)
  await p.context().close()
})

let failed = 0
try {
  for (const [name, f] of checks.filter(([n], i) => i % parts === part - 1 || n.startsWith('only calls'))) {
    const t = Date.now()
    try { await f(); console.log(`ok    ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`) } catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e instanceof Error ? e.message.slice(0, 3000) : e}`); for (const c of b.contexts()) await c.close() }
  }
} finally { await b.close(); await d.stop() }
process.exit(failed ? 1 : 0)
