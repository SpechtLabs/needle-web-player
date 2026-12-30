// Subsonic's sign-in asks for md5(password + salt), and browsers don't offer MD5.

const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]
const sines = Int32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32))

export function md5(text: string): string {
  const bytes = new TextEncoder().encode(text), n = bytes.length
  const data = new Uint8Array(((n + 8) >> 6) * 64 + 64), view = new DataView(data.buffer)
  data.set(bytes); data[n] = 0x80
  view.setUint32(data.length - 8, n * 8, true); view.setUint32(data.length - 4, Math.floor(n / 2 ** 29), true)
  let [a, b, c, d] = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476]
  for (let at = 0; at < data.length; at += 64) {
    const [a0, b0, c0, d0] = [a, b, c, d]
    for (let i = 0; i < 64; i++) {
      const round = i >> 4
      const f = round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d)
      const g = round === 0 ? i : round === 1 ? (5 * i + 1) & 15 : round === 2 ? (3 * i + 5) & 15 : (7 * i) & 15
      const x = (a + f + sines[i]! + view.getInt32(at + g * 4, true)) | 0, s = shifts[round * 4 + (i & 3)]!
      a = d; d = c; c = b; b = (b + ((x << s) | (x >>> (32 - s)))) | 0
    }
    a = (a + a0) | 0; b = (b + b0) | 0; c = (c + c0) | 0; d = (d + d0) | 0
  }
  const out = new DataView(new ArrayBuffer(16));
  [a, b, c, d].forEach((v, i) => out.setInt32(i * 4, v, true))
  return Array.from(new Uint8Array(out.buffer), (x) => x.toString(16).padStart(2, '0')).join('')
}
