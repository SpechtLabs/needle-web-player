import type { JSX } from 'preact'

const line = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const
const solid = { fill: 'currentColor', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linejoin': 'round' } as const
const shapes = {
  home: <path {...line} d="M4 11 12 4l8 7v8.5H14.5V14h-5v5.5H4z" />,
  search: <g {...line}><circle cx="10.5" cy="10.5" r="6" /><path d="m15 15 5 5" /></g>,
  queue: <path {...line} d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  songs: <g {...line}><ellipse cx="8" cy="17.5" rx="3" ry="2.4" /><path d="M11 17.5V5l7-1.6v3.8L11 9" /></g>,
  albums: <path {...line} d="M5 10h14v10H5zM7 7h10M9 4h6" />,
  artists: <g {...line}><circle cx="12" cy="8.5" r="3.8" /><path d="M5 20c.6-4 3.3-5.5 7-5.5S18.4 16 19 20" /></g>,
  people: <g {...line}><circle cx="9" cy="8.2" r="3.4" /><path d="M2.8 19.5c.5-3.800 2.900-5.300 6.200-5.300s5.700 1.500 6.200 5.300M15.500 4.900a3.400 3.400 0 0 1 0 6.600M17.800 14.600c2 .6 3.100 2.200 3.400 4.900" /></g>,
  lists: <g {...line}><path d="M4 6h11M4 11h8M4 16h5" /><ellipse cx="14.5" cy="18" rx="2.5" ry="2" /><path d="M17 18V9l3.5-1" /></g>,
  library: <path {...line} d="M5 5v14M9 5v14M13 5.5l5 13.5" />,
  play: <path {...solid} d="M7.5 5.2v13.6L18.8 12z" />,
  pause: <path {...solid} d="M7 5.5h2.8v13H7zM14.2 5.5H17v13h-2.8z" />,
  next: <path {...solid} d="M3.5 7v10l8-5zM12.5 7v10l8-5z" />,
  previous: <path {...solid} d="M20.5 7v10l-8-5zM11.5 7v10l-8-5z" />,
  shuffle: <path {...line} d="M3.5 7H7c4 0 6 10 10 10h3.5M3.5 17H7c1.5 0 2.7-1.4 3.7-3.2M13.3 10.2C14.3 8.4 15.5 7 17 7h3.5M18 4.5 20.5 7 18 9.5M18 14.5l2.5 2.5-2.5 2.5" />,
  repeat: <path {...line} d="M5 11V9.5A2.5 2.5 0 0 1 7.5 7H19M16.5 4.5 19 7l-2.5 2.5M19 13v1.5a2.5 2.5 0 0 1-2.5 2.5H5M7.5 14.5 5 17l2.5 2.5" />,
  one: <g {...line}><path d="M5 11V9.5A2.5 2.5 0 0 1 7.5 7H19M16.5 4.5 19 7l-2.5 2.5M19 13v1.5a2.5 2.5 0 0 1-2.5 2.5H5M7.5 14.5 5 17l2.5 2.5" /><path d="m11 11 1.5-.8v4" /></g>,
  plus: <path {...line} d="M12 5v14M5 12h14" />,
  more: <path {...line} stroke-width="2.6" d="M5.5 12h.01M12 12h.01M18.5 12h.01" />,
  grip: <path {...line} d="M5 9h14M5 15h14" />,
  close: <path {...line} d="m6 6 12 12M18 6 6 18" />,
  back: <path {...line} d="m14.5 5-7 7 7 7" />,
  down: <path {...line} d="m5 9 7 7 7-7" />,
  right: <path {...line} d="m9.5 5 7 7-7 7" />,
  settings: <g {...line}><path d="M4 7h9M17.5 7H20M4 17h2.5M11 17h9" /><circle cx="15.2" cy="7" r="2.2" /><circle cx="8.7" cy="17" r="2.2" /></g>,
  volume: <g {...line}><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" /><path d="M15.5 9.5a4 4 0 0 1 0 5M18 7a7.5 7.5 0 0 1 0 10" /></g>,
  heart: <path {...line} d="M12 20C6.5 15.9 3.8 12.9 3.8 9.4A4.4 4.4 0 0 1 12 7a4.4 4.4 0 0 1 8.2 2.4c0 3.5-2.7 6.5-8.2 10.6z" />,
  loved: <path {...solid} d="M12 20C6.5 15.9 3.8 12.9 3.8 9.4A4.4 4.4 0 0 1 12 7a4.4 4.4 0 0 1 8.2 2.4c0 3.5-2.7 6.5-8.2 10.6z" />,
  playing: <g {...line}><rect x="4" y="4" width="16" height="16" rx="3.5" /><path fill="currentColor" d="M10 8.8v6.4l5-3.2z" /></g>,
  devices: <g {...line}><path d="M12 17H5.5A1.5 1.5 0 0 1 4 15.5v-9A1.5 1.5 0 0 1 5.5 5h11A1.5 1.5 0 0 1 18 6.5V8M9 20h3" /><rect x="15" y="11" width="6" height="9" rx="1.5" /></g>,
  tv: <g {...line}><rect x="3" y="5" width="18" height="12" rx="1.8" /><path d="M8.5 20h7" /></g>,
  phone: <g {...line}><rect x="7" y="3.5" width="10" height="17" rx="2.2" /><path d="M11 17.5h2" /></g>,
  pad: <g {...line}><rect x="5" y="3.5" width="14" height="17" rx="2" /><path d="M10.5 17.5h3" /></g>,
  computer: <g {...line}><rect x="5" y="5" width="14" height="10" rx="1.5" /><path d="M2.5 18.5h19" /></g>,
  write: <path {...line} d="M4.5 19.5 6 15 16.2 4.8a1.9 1.9 0 0 1 2.7 0l.3.3a1.9 1.9 0 0 1 0 2.7L9 18z" />,
  check: <path {...line} d="m5 12.5 4.5 4.5L19 7.5" />,
} satisfies Record<string, JSX.Element>
export type IconName = keyof typeof shapes
export const Icon = ({ name }: { name: IconName }) => <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">{shapes[name]}</svg>

/** The song that plays, as a shape. */
export const Bars = ({ still }: { still?: boolean }) => <span class={still ? 'bars still' : 'bars'} aria-hidden="true"><i /><i /><i /></span>
