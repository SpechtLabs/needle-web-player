const two = (n: number) => String(n).padStart(2, '0')

/** 3:07, or 1:02:40 from an hour on. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0))
  return s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`
}
/** The same for a screen reader. */
export function spoken(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0)), m = Math.floor(s / 60)
  return [m ? count(m, 'minute') : '', count(s % 60, 'second')].filter(Boolean).join(' ')
}
/** "32 minutes", "1 h 38 min" */
export function length(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60))
  if (m < 60) return count(m, 'minute')
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`
}
/** "13 November", with the year if it's another one. */
export const day = (at: string, now = new Date()) => { const d = new Date(at); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) }) }
export const count = (n: number, one: string) => `${n.toLocaleString('en')} ${one}${n === 1 ? '' : 's'}`
export const sum = (songs: readonly { seconds: number }[]) => songs.length ? `${count(songs.length, 'song')} · ${length(songs.reduce((n, s) => n + s.seconds, 0))}` : 'No songs yet'
