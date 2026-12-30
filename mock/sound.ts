// A quiet chord as FLAC or WAV, computed on the spot. Songs of one album go through without a jump in the wave, so a gap can be heard and measured.

export const rate = 44100

export function chord(root: number, from: number, count: number): Int16Array {
  const out = new Int16Array(count), w = (2 * Math.PI) / rate
  const [a, b, c] = [root * w, root * 1.5 * w, root * 2.52 * w]
  for (let i = 0; i < count; i++) {
    const n = from + i
    out[i] = Math.round(3200 * Math.sin(a * n) + 2000 * Math.sin(b * n) + 1300 * Math.sin(c * n) * (0.6 + 0.4 * Math.sin(1.1 * w * n)))
  }
  return out
}

const crc8 = new Uint8Array(256), crc16 = new Uint16Array(256)
for (let i = 0; i < 256; i++) {
  let a = i, b = i << 8
  for (let k = 0; k < 8; k++) { a = a & 0x80 ? (a << 1) ^ 0x07 : a << 1; b = b & 0x8000 ? (b << 1) ^ 0x8005 : b << 1 }
  crc8[i] = a; crc16[i] = b
}

function utf8(n: number): number[] {
  if (n < 0x80) return [n]
  if (n < 0x800) return [0xc0 | (n >> 6), 0x80 | (n & 63)]
  return [0xe0 | (n >> 12), 0x80 | ((n >> 6) & 63), 0x80 | (n & 63)]
}

/** One channel, 16 bit, stored without compression. A valid file all the same. */
export function flac(samples: Int16Array): Buffer {
  const block = 4096, out = Buffer.alloc(42 + samples.length * 2 + Math.ceil(samples.length / block) * 16)
  out.write('fLaC', 0)
  out[4] = 0x80; out.writeUIntBE(34, 5, 3)
  out.writeUInt16BE(block, 8); out.writeUInt16BE(block, 10)
  // 20 bits rate, 3 bits channels - 1, 5 bits depth - 1, 36 bits length
  out[18] = rate >> 12; out[19] = (rate >> 4) & 255; out[20] = ((rate & 15) << 4) | 0; out[21] = 15 << 4
  out.writeUInt32BE(samples.length, 22)
  let at = 42
  for (let f = 0, s = 0; s < samples.length; f++, s += block) {
    const n = Math.min(block, samples.length - s), start = at, whole = n === block
    out[at++] = 0xff; out[at++] = 0xf8; out[at++] = ((whole ? 12 : 7) << 4) | 9; out[at++] = 0x08
    for (const b of utf8(f)) out[at++] = b
    if (!whole) at = out.writeUInt16BE(n - 1, at)
    let c = 0
    for (let i = start; i < at; i++) c = crc8[c ^ out[i]!]!
    out[at++] = c
    out[at++] = 0x02
    for (let i = 0; i < n; i++) { const v = samples[s + i]!; out[at++] = (v >> 8) & 255; out[at++] = v & 255 }
    let d = 0
    for (let i = start; i < at; i++) d = ((d << 8) & 0xffff) ^ crc16[(d >> 8) ^ out[i]!]!
    at = out.writeUInt16BE(d, at)
  }
  return out.subarray(0, at)
}

/** What the mock sends where Navidrome would send Opus. The length in the head is open, as in a real conversion. */
export function wav(samples: Int16Array): Buffer {
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + samples.length * 2, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22)
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(samples.length * 2, 40)
  return Buffer.concat([h, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)])
}
