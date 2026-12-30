// The player on 127.0.0.1:4598 with the mock behind it. Ends both with Ctrl-C.
import { execFileSync, spawn } from 'node:child_process'
import { dirname } from 'node:path'
import { startMock, type Mock } from '../mock/mock.ts'
import { buildPage } from './build.ts'

const root = dirname(import.meta.dirname)
export interface Demo { url: string; mock: Mock; log: () => string; stop: () => Promise<void> }
export async function startDemo({ port = 4598, mockPort = 4599, extra = 0, playlists = true, build = true, show = false } = {}): Promise<Demo> {
  if (build) { await buildPage(); execFileSync('mise', ['exec', '--', 'go', 'build', '-trimpath', '-ldflags=-s -w', '-o', 'bin/needle-web-player', './server'], { cwd: root, stdio: 'inherit' }) }
  const mock = await startMock({ port: mockPort, extra, playlists }), url = `http://127.0.0.1:${port}`
  const server = spawn(`${root}/bin/needle-web-player`, { env: { NAVIDROME_URL: mock.url, LISTEN: `127.0.0.1:${port}` }, stdio: ['ignore', 'pipe', 'inherit'] })
  let log = ''
  server.stdout.on('data', (d) => { log += d; if (show) process.stdout.write(d) })
  for (let i = 0; ; i++) { try { if ((await fetch(`${url}/healthz`)).ok) break } catch { if (i > 50) throw new Error('the server does not start') } await new Promise((r) => setTimeout(r, 100)) }
  // The mock may have been swapped for another one meanwhile.
  const demo: Demo = { url, mock, log: () => log, stop: async () => { server.kill(); await demo.mock.close() } }
  return demo
}
if (import.meta.main) {
  const d = await startDemo({ show: true, extra: Number(process.env.MOCK_EXTRA_SONGS ?? 0) })
  console.log(`\nneedle on ${d.url}, name demo, password demo`)
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, () => void d.stop().then(() => process.exit()))
}
