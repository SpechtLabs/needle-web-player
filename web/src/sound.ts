// Which stream to ask for, and what may be said about it.
import type { Song } from './library.ts'
import { rest } from './rest.ts'

export type Quality = 'original' | 'opus192' | 'opus96'
export interface Stream { song: string; format: 'raw' | 'opus' | 'mp3'; kbps: number; why: '' | 'browser' | 'choice' | 'failed' }
export type CanPlay = (type: string) => boolean

/** The types a browser is asked about for a file name's ending. Lossless in an m4a is Apple's, and only some browsers have it. */
export function typeOf(s: Song): string {
  switch (s.suffix) {
    case 'flac': return 'audio/flac'
    case 'mp3': return 'audio/mpeg'
    case 'm4a': case 'mp4': case 'm4b': return isAppleLossless(s) ? 'audio/mp4; codecs="alac"' : 'audio/mp4; codecs="mp4a.40.2"'
    case 'aac': return 'audio/aac'
    case 'opus': return 'audio/ogg; codecs="opus"'
    case 'ogg': case 'oga': return 'audio/ogg; codecs="vorbis"'
    case 'wav': return 'audio/wav'
    case 'aif': case 'aiff': return 'audio/aiff'
    case 'webm': return 'audio/webm; codecs="opus"'
    default: return ''
  }
}
/** AAC stays well under 400 kbit/s. Servers may name a bit depth for it as well, so that says nothing. */
const isAppleLossless = (s: Song) => ['m4a', 'mp4', 'm4b'].includes(s.suffix) && s.kbps > 400

export function choose(s: Song, quality: Quality, can: CanPlay, refused = false): Stream {
  const type = typeOf(s), plays = !refused && type !== '' && can(type), kbps = quality === 'opus96' ? 96 : 192
  // Encoding a small file again saves little and loses more.
  const small = s.kbps > 0 && s.kbps <= kbps * 1.35
  if (plays && (quality === 'original' || small)) return { song: s.id, format: 'raw', kbps: 0, why: '' }
  const format = can('audio/ogg; codecs="opus"') ? 'opus' : 'mp3'
  return { song: s.id, format, kbps: format === 'mp3' && kbps < 128 ? 128 : kbps, why: refused ? 'failed' : plays ? 'choice' : 'browser' }
}

export function address(s: Stream, from = 0): string {
  const q = new URLSearchParams({ id: s.song, format: s.format })
  if (s.format !== 'raw') q.set('maxBitRate', String(s.kbps))
  if (s.format !== 'raw' && from > 0) q.set('timeOffset', String(Math.floor(from)))
  return rest('stream', q)
}

export function formatName(s: Song): string {
  if (isAppleLossless(s)) return 'Apple Lossless'
  return ({ flac: 'FLAC', mp3: 'MP3', m4a: 'AAC', m4b: 'AAC', mp4: 'AAC', aac: 'AAC', opus: 'Opus', ogg: 'Ogg Vorbis', oga: 'Ogg Vorbis', wma: 'WMA', wav: 'WAV', aif: 'AIFF', aiff: 'AIFF', ape: 'Monkey’s Audio', wv: 'WavPack', dsf: 'DSD', dff: 'DSD' } as Record<string, string>)[s.suffix] ?? s.suffix.toUpperCase()
}
const lossless = (s: Song) => ['flac', 'wav', 'aif', 'aiff', 'ape', 'wv', 'dsf', 'dff'].includes(s.suffix) || isAppleLossless(s)

/** "FLAC, 44.1 kHz, 16 bit", "MP3, 320 kbit/s" */
export function fileLine(s: Song): string {
  const out = [formatName(s)]
  if (lossless(s)) { if (s.hertz) out.push(`${+(s.hertz / 1000).toFixed(1)} kHz`); if (s.bits) out.push(`${s.bits} bit`) } else if (s.kbps) out.push(`${s.kbps} kbit/s`)
  return out.join(', ')
}

/** Only what's known: what the file is and what was asked for. */
export function soundLine(s: Song, stream: Stream): string {
  if (stream.format === 'raw') return `${fileLine(s)}, as it is on the server`
  const sent = `${stream.format === 'opus' ? 'Opus' : 'MP3'}, ${stream.kbps} kbit/s`
  return `${sent}, converted from ${formatName(s)}`
}
export function soundSteps(s: Song, stream: Stream, volume: number): { title: string; text: string; note?: string }[] {
  const why = { '': '', browser: `This browser doesn't play ${formatName(s)}.`, choice: 'You chose smaller files in the settings.', failed: "The browser couldn't play the original." }[stream.why]
  return [
    { title: 'On the server', text: fileLine(s) },
    stream.format === 'raw' ? { title: 'On the way', text: 'The same file, unchanged' } : { title: 'On the way', text: `Asked for ${stream.format === 'opus' ? 'Opus' : 'MP3'} at ${stream.kbps} kbit/s`, note: why },
    volume < 1 ? { title: 'Volume', text: `${Math.round(volume * 100)} %`, note: 'The browser scales every sample.' } : { title: 'Volume', text: 'Full, so nothing is scaled here' },
    { title: 'In this browser', text: 'Decoded and mixed by the browser', note: "What it and the system do on the way to the speaker can't be seen from a page." },
  ]
}
