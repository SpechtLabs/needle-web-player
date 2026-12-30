/** Two devices changed the same playlist. The order is ours; songs they added come in behind the song they put them behind, songs they removed go. */
export function merge(base: readonly string[], mine: readonly string[], theirs: readonly string[]): string[] {
  if (same(mine, base) || same(mine, theirs)) return [...theirs]
  if (same(theirs, base)) return [...mine]
  const count = (l: readonly string[], s: string) => l.reduce((n, x) => n + (x === s ? 1 : 0), 0)
  const out = [...mine], extra = new Map<string, number>()
  for (const s of theirs) extra.set(s, (extra.get(s) ?? 0) + 1)
  for (const s of base) extra.set(s, (extra.get(s) ?? 0) - 1)
  for (const [s, n] of extra) for (let i = n; i < 0; i++) { const at = out.lastIndexOf(s); if (at >= 0) out.splice(at, 1) }
  // Added on both devices: once is enough.
  for (const [s, n] of extra) if (n > 0) extra.set(s, Math.max(0, n - Math.max(0, count(mine, s) - count(base, s))))
  const fresh: number[] = []
  for (let i = theirs.length - 1; i >= 0; i--) { const s = theirs[i]!, n = extra.get(s) ?? 0; if (n > 0) { extra.set(s, n - 1); fresh.unshift(i) } }
  for (const i of fresh) {
    const before = i ? out.lastIndexOf(theirs[i - 1]!) : -1
    out.splice(i === 0 ? 0 : before < 0 ? out.length : before + 1, 0, theirs[i]!)
  }
  return out
}
export const same = (a: readonly string[], b: readonly string[]) => a === b || (a.length === b.length && a.every((x, i) => x === b[i]))

/** Moves the songs at these places in front of the one at `to`, counted before the move. */
export function moved<T>(list: readonly T[], places: ReadonlySet<number>, to: number): T[] {
  const stays = (_: T, i: number) => !places.has(i)
  return [...list.slice(0, to).filter(stays), ...list.filter((_, i) => places.has(i)), ...list.slice(to).filter((_, i) => !places.has(i + to))]
}
