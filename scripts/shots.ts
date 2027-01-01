// Pictures of every page, from a phone to a wide screen, light and dark.
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, webkit, type Browser, type Page } from 'playwright'
import { startDemo } from './demo.ts'

const out = join(import.meta.dirname, '../shots')
const sizes: Record<string, [number, number, boolean, number]> = { phone: [390, 844, true, 2], tablet: [834, 1194, true, 1.5], laptop: [1280, 800, false, 1.5], wide: [1920, 1080, false, 1] }
const only = process.argv.slice(2)
const wants = (n: string) => !only.length || only.some((o) => n.includes(o))

/** BROWSER=webkit takes the engine of Safari instead, and CHROMIUM a Chromium that's installed already. */
export const isWebKit = process.env.BROWSER === 'webkit'
export const launch = () => (isWebKit ? webkit.launch() : chromium.launch({ executablePath: process.env.CHROMIUM, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] }))

export async function visit(b: Browser, url: string, size: string, dark: boolean, more: object = {}, name = 'demo'): Promise<Page> {
  const [width, height, touch, scale] = sizes[size]!
  const c = await b.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: size === 'phone', deviceScaleFactor: scale, colorScheme: dark ? 'dark' : 'light', ...more })
  const p = await c.newPage()
  p.on('pageerror', (e) => console.error('PAGE ERROR', e.message)); p.on('console', (m) => { if (m.type() === 'error') console.error('CONSOLE', m.text()) })
  await p.goto(url)
  await p.fill('[name=user]', name); await p.fill('[name=password]', name); await p.click('button.main')
  await p.waitForSelector('.app')
  return p
}
export const go = async (p: Page, hash: string) => { await p.evaluate((h) => { location.hash = h }, hash); await p.waitForTimeout(150) }

/** Pictures are there. Waiting for a quiet network would wait for the song as well. */
export const settle = async (p: Page) => { await p.waitForTimeout(200); await p.waitForFunction(() => [...document.images].every((i) => i.complete || i.getBoundingClientRect().top > innerHeight)); await p.waitForTimeout(250) }

if (import.meta.main) {
  await mkdir(out, { recursive: true })
  const d = await startDemo({ port: Number(process.env.PORT ?? 4598), mockPort: Number(process.env.PORT ?? 4598) + 1, build: !process.env.BUILT }), b = await launch()
  try {
    for (const size of Object.keys(sizes)) for (const dark of [false, true]) {
      const name = (n: string) => `${size}-${n}${dark ? '-dark' : ''}`
      const all = ['1home', '2list', '3typing', '4player', '5queue', '6search', '7songs', '8albums', '9album', 'artists', 'artist', 'favorites', 'library', 'menu', 'settings', 'new', 'playlists']
      if (!all.some((n) => wants(name(n)))) continue
      const p = await visit(b, d.url, size, dark)
      const shot = async (n: string) => { if (!wants(name(n))) return; await settle(p); await p.screenshot({ path: join(out, `${isWebKit ? 'webkit-' : ''}${name(n)}.png`) }) }
      const type = async (t: string) => { await p.locator('.line input').click(); await p.keyboard.type(t, { delay: 15 }) }
      await go(p, '/playlist/pl-1')
      await p.locator('.body .row-main').nth(5).click()
      await go(p, '/songs')
      for (const [i, pick] of [[3, 'Play next'], [8, 'Add to queue'], [12, 'Add to queue']] as const) { await p.locator('.row .more').nth(i).click({ force: true }); await p.getByRole('menuitem', { name: pick }).click() }
      await p.evaluate(() => { const n = (window as never as { needle: { player: { seek(t: number): void; pause(): void } } }).needle; n.player.seek(72); n.player.pause() })
      await p.waitForTimeout(9200)
      await go(p, '/'); await shot('1home')
      await go(p, '/playlist/pl-2'); await shot('2list')
      await type('sal'); await shot('3typing')
      await go(p, '/playing'); await shot('4player')
      await go(p, '/queue'); await shot('5queue')
      await go(p, '/search'); await type('har'); await shot('6search')
      await go(p, '/songs'); await shot('7songs')
      await go(p, '/albums'); await shot('8albums')
      await go(p, '/album/al-4'); await shot('9album')
      await go(p, '/artists'); await shot('artists')
      await go(p, '/artist/ar-1'); await shot('artist')
      await go(p, '/playlists'); await shot('playlists')
      await go(p, '/favorites'); await shot('favorites')
      await go(p, '/library'); await shot('library')
      await go(p, '/settings'); await shot('settings')
      await go(p, '/new'); await shot('new')
      await go(p, '/playlist/pl-1'); await p.locator('.body .row .more').nth(2).click({ force: true }); await shot('menu')
      await p.context().close()
    }
  } finally { await b.close(); await d.stop() }
}
