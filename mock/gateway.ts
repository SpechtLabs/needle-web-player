// A pretend AI gateway: it answers Anthropic's Messages API like a model that reads the library, at about the speed of one.
// It only knows words: whatever a wish has in common with titles, albums and genres, and the rest by chance.
import { createServer, type Server } from 'node:http'

export interface Gateway { server: Server; url: string; asked: { system: { text: string }[]; messages: { role: string; content: string }[] }[]; /** What it answers instead: a status, or "budget". */ trouble: number | 'budget' | null; /** The connection breaks after so many lines. */ breaks: number; close(): Promise<void> }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const words = (s: string) => s.toLowerCase().match(/\p{L}{3,}/gu) ?? []

/** `speed` 0 answers at once. */
export async function startGateway({ port = 0, speed = 1 } = {}): Promise<Gateway> {
  const asked: Gateway['asked'] = []
  const g: Gateway = { server: null as never, url: '', asked, trouble: null, breaks: 0, close: async () => { g.server.closeAllConnections(); g.server.close() } }
  g.server = createServer(async (req, res) => {
    if (!/^Bearer ey/.test(req.headers.authorization ?? '')) { res.statusCode = 401; return res.end() }
    if (g.trouble) { if (g.trouble === 'budget') res.setHeader('X-Should-Retry', 'false'); res.statusCode = g.trouble === 'budget' ? 429 : g.trouble; return res.end('{}') }
    if (req.url === '/v1/models') { res.setHeader('Content-Type', 'application/json'); return res.end('{"data":[{"id":"claude-sonnet-5-5"},{"id":"claude-haiku-5-5"}]}') }
    let b = ''; for await (const c of req) b += c
    const q = JSON.parse(b) as Gateway['asked'][number]
    asked.push(q)
    res.setHeader('Content-Type', 'text/event-stream')
    const say = (e: object) => res.write(`event: x\ndata: ${JSON.stringify(e)}\n\n`)
    say({ type: 'message_start', message: { usage: { input_tokens: Math.round(b.length / 4) } } })
    await sleep(1500 * speed); say({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }); await sleep(3500 * speed)
    let n = 0
    for (const line of answer(q)) {
      if (res.destroyed) return
      if (g.breaks && ++n > g.breaks) { g.breaks = 0; await sleep(80); res.destroy(); return }
      for (const text of [line.slice(0, 4), line.slice(4) + '\n']) say({ type: 'content_block_delta', delta: { type: 'text_delta', text } })
      await sleep(/^[+-]/.test(line) ? 130 * speed : 260 * speed)
    }
    say({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 200 } })
    res.end()
  })
  await new Promise<void>((ok) => { g.server.listen(port, '127.0.0.1', ok) })
  const at = g.server.address()
  g.url = `http://127.0.0.1:${typeof at === 'object' && at ? at.port : port}`
  return g
}

interface Known { n: number; title: string; artist: string; text: string; seconds: number }
function answer(q: Gateway['asked'][number]): string[] {
  const songs: Known[] = []
  let album = '', artist = ''
  for (const l of q.system[0]!.text.split('\n')) {
    if (l.startsWith('# ')) { album = l.slice(2); artist = album.split(' | ')[0]! }
    const m = /^(\d+) (.*) (\d+):(\d\d)(?: \| (.*))?$/.exec(l)
    if (m) songs.push({ n: Number(m[1]), title: m[2]!, artist: m[5] ?? artist, text: `${m[2]} ${album}`.toLowerCase(), seconds: Number(m[3]) * 60 + Number(m[4]) })
  }
  const all = q.messages.at(-1)!.content, [before = '', wish = ''] = all.split('What they want: '), now = [...before.matchAll(/^(\d+) /gm)].map((m) => Number(m[1]))
  const want = new Set(words(wish)), luck = (s: Known) => ((s.n * 7919 + wish.length * 31) % 101) / 101
  const ranked = songs.filter((s) => !now.includes(s.n)).map((s) => [s, [...want].filter((w) => s.text.includes(w)).length + luck(s)] as const).sort((a, b) => b[1] - a[1]).map((x) => x[0])
  // Nobody twice in a row.
  const spread = (n: number) => { const out: Known[] = [], rest = [...ranked]; while (out.length < n && rest.length) { const i = Math.max(0, rest.findIndex((s) => s.artist !== out.at(-1)?.artist)); out.push(...rest.splice(i, 1)) } return out }
  if (q.messages.length > 1) return spread(20).map((s) => `+ ${s.n}`)
  // Goes on with one that broke off. It stops by itself when the server has heard enough.
  if (wish.startsWith('This broke off')) { const h = /(\d+)\s*(?:h\b|hours?)/i.exec(wish); return [...(h ? [`length: ${Number(h[1]) * 60} minutes`] : []), ...spread(h ? 20 : Math.max(4, 22 - now.length)).map((s) => `+ ${s.n}`)] }
  if (!now.length || before.startsWith('Their playlist')) {
    const hours = /(\d+)\s*(?:h\b|hours?|stunden?)/i.exec(wish), n = /(\d+)\s*songs?/i.exec(wish)
    return [
      'understood: Warm, unhurried songs with real instruments, and nothing that shouts.', 'name: Slow Afternoon',
      ...(hours ? [`length: ${Number(hours[1]) * 60} minutes`] : n ? [`length: ${n[1]} songs`] : []),
      ...(/harp|techno|metal/i.test(wish) ? ['lacks: There’s hardly any of that in your library, so a few neighbours fill in.'] : []),
      ...(/nothing at all/.test(wish) ? [] : spread(hours ? 30 : Number(n?.[1] ?? 22)).map((s) => `+ ${s.n}`)),
    ]
  }
  if (/mix it up/i.test(wish)) return ['understood: Turns the order around.', 'new', ...now.toReversed().map((n) => `+ ${n}`)]
  const named = ranked.filter((s) => wish.toLowerCase().includes(s.title.toLowerCase())).slice(0, 3)
  if (named.length) return ['understood: Adds what you named where it fits.', ...named.map((s, i) => `+ ${s.n} after ${now[Math.min(now.length - 1, 3 + i * 5)]}`)]
  const out = now.filter((_, i) => i % 5 === 2).slice(0, 4), put = spread(out.length)
  return ['understood: Swaps the loud ones for quieter songs.', ...out.flatMap((n, i) => [`+ ${put[i]!.n} after ${n}`, `- ${n}`])]
}
