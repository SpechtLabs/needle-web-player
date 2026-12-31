// More, less or never: which way somebody steers the suggestions. It's kept as the rating on the server. The same as Steer in needle.

export type Steer = 'more' | 'less' | 'never' | 'neutral'

/** No stars are the same as three, and from there it goes up or down. */
export function steered(stars: number, to: Steer): number {
  const n = stars || 3, r = to === 'more' ? Math.min(5, n + 1) : to === 'less' ? Math.max(2, n - 1) : to === 'never' ? 1 : 3
  return r === 3 ? 0 : r
}
export const steerState = (stars: number): string | undefined => ({ 5: 'much more often', 4: 'more often', 2: 'less often', 1: 'never' })[stars]
