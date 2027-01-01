// Stands in for the plugin in Navidrome: changes playlists in their owner's name, for the people somebody chose.
import { readFileSync } from 'node:fs'
import type { Mock } from './mock.ts'

interface Wish { id: string; do: string; user: string; playlist: string; songs?: string[]; index?: number }
export async function startPlugin(url: string, folder: string, mock: () => Mock, people = ['demo', 'ben']) {
  const token = readFileSync(`${folder}/plugin-token`, 'utf8').trim()
  // Node's own takes headers, which the browser's doesn't.
  const ws = new WebSocket(`${url.replace('http', 'ws')}/plugin`, { headers: { Authorization: `Bearer ${token}` } } as never)
  const hello = () => ws.send(JSON.stringify({ people: people.map((user) => ({ user, name: user === 'demo' ? 'Demo' : 'Ben' })) }))
  ws.addEventListener('message', (e) => {
    const w: Wish = JSON.parse(String(e.data)), m = mock(), l = m.lists.find((x) => x.id === w.playlist && x.owner === w.user)
    const say = (x: object) => ws.send(JSON.stringify({ id: w.id, ...x }))
    if (!l) return say({ error: 'gone' })
    if (w.do === 'add') l.songs.push(...(w.songs ?? []).flatMap((i) => m.song(i) ?? []))
    if (w.do === 'remove') { if (l.songs[w.index ?? 0]?.id !== w.songs?.[0]) return say({ error: "that song isn't there" }); l.songs.splice(w.index ?? 0, 1) }
    if (w.do !== 'get') l.changed = new Date().toISOString()
    return say({ playlist: { owner: l.owner, name: l.name, comment: l.comment, changed: l.changed, songs: l.songs.map((s) => s.id) } })
  })
  await new Promise<void>((ok, no) => { ws.addEventListener('open', () => ok()); ws.addEventListener('error', () => no(new Error("the plugin can't connect"))) })
  hello(); const beat = setInterval(hello, 5000)
  return { stop: () => { clearInterval(beat); ws.close() } }
}
