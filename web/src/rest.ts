// Where calls to Navidrome go. Usually this page's own server forwards them and adds who's asking.
// Behind a proxy that signs people in, they go to Navidrome itself, on the same address, and the proxy adds it.
import { recall, remember } from './store.ts'

const added = { v: '1.16.1', c: 'needle-web', f: 'json' }
let straight = recall('straight', false)
export const isStraight = () => straight
export function goStraight(yes: boolean) { straight = yes; remember('straight', yes) }

/** Adds what Navidrome wants from every caller, if nobody in between does. */
export function complete(q: URLSearchParams): URLSearchParams {
  if (straight) for (const [k, v] of Object.entries(added)) q.set(k, v)
  return q
}
export const rest = (name: string, q: URLSearchParams) => `rest/${name}?${complete(q)}`
