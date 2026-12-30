// The player on 127.0.0.1:4598 with the mock behind it. Ends both with Ctrl-C.
import { execFileSync, spawn } from 'node:child_process'
import { createServer, request } from 'node:http'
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

/** One address for both, as Tailscale Serve does it: /rest and /app go to the mock, the rest to needle, and `name` is who's asking. */
export async function startFront({ port = 4597, name = 'demo' } = {}) {
  const header = 'Tailscale-User-Login'
  const mock = await startMock({ port: port - 2, header })
  const needle = spawn(`${root}/bin/needle-web-player`, { env: { USER_HEADER: header, LISTEN: `127.0.0.1:${port - 1}` }, stdio: ['ignore', 'ignore', 'inherit'] })
  const front = createServer((q, r) => {
    const { [header.toLowerCase()]: _, ...headers } = q.headers, to = /^\/(rest|app)\//.test(q.url ?? '') ? port - 2 : port - 1
    const go = request({ host: '127.0.0.1', port: to, path: q.url, method: q.method, headers: name ? { ...headers, [header]: name } : headers }, (a) => { r.writeHead(a.statusCode ?? 502, a.headers); a.pipe(r) })
    go.on('error', () => { r.statusCode = 502; r.end() }); r.on('close', () => go.destroy()); q.pipe(go)
  })
  await new Promise<void>((ok) => { front.listen(port, '127.0.0.1', ok) })
  const url = `http://127.0.0.1:${port}`
  for (let i = 0; ; i++) { if ((await fetch(`${url}/healthz`).catch(() => null))?.ok) break; if (i > 50) throw new Error('the server does not start'); await new Promise((r) => setTimeout(r, 100)) }
  return { url, mock, stop: async () => { front.closeAllConnections(); front.close(); needle.kill(); await mock.close() } }
}
if (import.meta.main) {
  const d = await startDemo({ show: true, extra: Number(process.env.MOCK_EXTRA_SONGS ?? 0) })
  console.log(`\nneedle on ${d.url}, name demo, password demo`)
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, () => void d.stop().then(() => process.exit()))
}
