// The real app and this page on one server, as Tailscale Serve puts them together: the page controls the app in a simulator.
//   node scripts/check-app.ts <simulator> <needle.app>
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { startFront } from './demo.ts'
import { go, launch } from './shots.ts'

const [sim, app] = process.argv.slice(2) as [string, string], sh = (...a: string[]) => execFileSync('xcrun', ['simctl', ...a], { encoding: 'utf8' })
const id = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleIdentifier', `${app}/Info.plist`], { encoding: 'utf8' }).trim()
const d = await startFront({ port: 4647 }), b = await launch()
try { sh('boot', sim) } catch { /* it's on already */ }
sh('bootstatus', sim); sh('install', sim, app)
const p = await (await b.newContext({ viewport: { width: 1280, height: 800 } })).newPage(); await p.goto(d.url); await p.locator('.app').waitFor()
type Inner = { needle: { devices: { value: { id: string; name: string; kind: string; now: { title: string; playing: boolean } | null }[] }; far: { value: { isKnown: boolean } | null }; player: { time: { value: number }; playing: { value: boolean } }; song: { value: { title: string } | undefined } } }
const look = () => p.evaluate(() => { const n = (window as never as Inner).needle; return { device: n.devices.value[0], known: n.far.value?.isKnown, title: n.song.value?.title, time: n.player.time.value, playing: n.player.playing.value } })
const until = async (what: string, ok: (s: Awaited<ReturnType<typeof look>>) => boolean, seconds = 15) => {
  const began = Date.now()
  for (;;) { const s = await look(); if (ok(s)) { console.log(`ok  ${what} (${Date.now() - began} ms)`); return s } if (Date.now() - began > seconds * 1000) throw new Error(`never: ${what}: ${JSON.stringify(s)}`); await new Promise((r) => setTimeout(r, 50)) }
}
try {
  sh('launch', '--terminate-running-process', sim, id, '-demo', 'YES', '-server', d.url)
  const s = await until('the app shows up', (s) => !!s.device); console.log('   ', s.device)
  await go(p, '/playlist/pl-2')
  await p.getByRole('button', { name: 'Play on another device' }).first().click(); await p.getByRole('menuitemradio').nth(1).click()
  await until('it says what it plays', (s) => !!s.known)
  await p.locator('.body .row').nth(1).dblclick()
  const on = await until('the app plays what was picked here', (s) => s.playing && s.device?.now?.playing === true && s.device.now.title === s.title)
  await new Promise((r) => setTimeout(r, 2500)); assert.ok((await look()).time > 2, 'the time stands still')
  await p.getByRole('button', { name: 'Next song' }).first().click(); await until('the next song', (s) => s.device?.now?.title !== on.title && s.device?.now?.title === s.title)
  await new Promise((r) => setTimeout(r, 2500))
  await p.getByRole('button', { name: 'Pause' }).first().click(); await until('a pause', (s) => s.device?.now?.playing === false)
  sh('io', sim, 'screenshot', process.env.SHOT ?? '/dev/null')
  sh('terminate', sim, id); await p.getByText('is gone. Back to this browser').first().waitFor({ timeout: 15_000 }); console.log('ok  it says when the app is gone')
} catch (e) {
  sh('io', sim, 'screenshot', process.env.SHOT ?? '/dev/null'); console.log(d.mock.calls.join(' ').slice(-900)); throw e
} finally { await b.close(); await d.stop() }
