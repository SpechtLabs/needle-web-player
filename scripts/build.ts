// Bundles the page into server/dist, from where the server takes it into its binary.
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'

const root = dirname(import.meta.dirname), out = join(root, 'server/dist')
export async function buildPage() {
  await rm(out, { recursive: true, force: true })
  await mkdir(join(out, 'assets'), { recursive: true })
  await writeFile(join(out, '.gitkeep'), '')
  const r = await build({
    absWorkingDir: root, entryPoints: { app: 'web/src/main.tsx', style: 'web/src/style.css' }, bundle: true, minify: true, format: 'esm', target: ['es2022', 'safari16.4', 'firefox121', 'chrome111'],
    jsx: 'automatic', jsxImportSource: 'preact', loader: { '.woff2': 'file' }, entryNames: 'assets/[name]-[hash]', assetNames: 'assets/[name]-[hash]', outdir: out, metafile: true, write: false, legalComments: 'none',
  })
  const files = new Map(r.outputFiles.map((f) => [f.path.slice(out.length + 1), Buffer.from(f.contents)]))
  for (const name of ['favicon.svg', 'icon.svg', 'icon-180.png', 'icon-512.png', 'manifest.webmanifest']) files.set(name, await readFile(join(root, 'web', name)))
  const find = (start: string, end: string) => [...files.keys()].find((f) => f.startsWith(start) && f.endsWith(end))!
  const html = (await readFile(join(root, 'web/index.html'), 'utf8')).replace('%SCRIPT%', find('assets/app', '.js')).replace('%STYLE%', find('assets/style', '.css'))
  files.set('index.html', Buffer.from(html))
  let whole = 0, sent = 0
  for (const [name, body] of files) {
    await writeFile(join(out, name), body)
    const packed = ['.woff2', '.png'].includes(extname(name)) ? body : gzipSync(body, { level: 9 })
    if (packed !== body) await writeFile(join(out, `${name}.gz`), packed)
    whole += body.length; sent += packed.length
    if (basename(name).startsWith('app') || extname(name) === '.css') console.log(`${name}  ${(body.length / 1024).toFixed(1)} kB, ${(packed.length / 1024).toFixed(1)} kB packed`)
  }
  console.log(`all of it  ${(whole / 1024).toFixed(0)} kB, ${(sent / 1024).toFixed(0)} kB packed  ${createHash('sha256').update(html).digest('hex').slice(0, 8)}`)
}
if (import.meta.main) await buildPage()
