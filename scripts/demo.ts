// The player on 127.0.0.1:4598 with the mock behind it. Ends both with Ctrl-C.
import { execFileSync, spawn } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname } from 'node:path'
import { startMock, type Mock } from '../mock/mock.ts'
import { startGateway, type Gateway } from '../mock/gateway.ts'
import { startPlugin } from '../mock/plugin.ts'
import { buildPage } from './build.ts'

const root = dirname(import.meta.dirname)
/** What needle's server needs to know about a pretend AI gateway. */
function settingsOf(g: Gateway) {
  const file = `${mkdtempSync(`${tmpdir()}/needle-`)}/key.pem`
  writeFileSync(file, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  return { AI_GATEWAY_URL: g.url, AI_KEY_FILE: file }
}
export interface Demo { url: string; folder: string; mock: Mock; gateway: Gateway | null; log: () => string; stop: () => Promise<void> }
export async function startDemo({ port = 4598, mockPort = 4599, extra = 0, playlists = true, build = true, show = false, speed = null as number | null } = {}): Promise<Demo> {
  if (build) { await buildPage(); execFileSync('mise', ['exec', '--', 'go', 'build', '-trimpath', '-ldflags=-s -w', '-o', 'bin/needle-web-player', './server'], { cwd: root, stdio: 'inherit' }) }
  const mock = await startMock({ port: mockPort, extra, playlists }), gateway = speed === null ? null : await startGateway({ speed }), url = `http://127.0.0.1:${port}`, folder = mkdtempSync(`${tmpdir()}/needle-shares-`)
  const server = spawn(`${root}/bin/needle-web-player`, { env: { SHARE_DIR: folder, NAVIDROME_URL: mock.url, LISTEN: `127.0.0.1:${port}`, ...(gateway ? settingsOf(gateway) : {}) }, stdio: ['ignore', 'pipe', 'inherit'] })
  let log = ''
  server.stdout.on('data', (d) => { log += d; if (show) process.stdout.write(d) })
  for (let i = 0; ; i++) { try { if ((await fetch(`${url}/healthz`)).ok) break } catch { if (i > 50) throw new Error('the server does not start') } await new Promise((r) => setTimeout(r, 100)) }
  // The mock may have been swapped for another one meanwhile.
  const demo: Demo = { url, folder, mock, gateway, log: () => log, stop: async () => { plugin.stop(); server.kill(); await gateway?.close(); await demo.mock.close() } }
  const plugin = await startPlugin(url, folder, () => demo.mock)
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
  const d = await startDemo({ show: true, speed: Number(process.env.SPEED ?? 1), extra: Number(process.env.MOCK_EXTRA_SONGS ?? 0) })
  console.log(`\nneedle on ${d.url}, name demo, password demo`)
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, () => void d.stop().then(() => process.exit()))
}
