// Refuses passwords that appear in known data leaks (HaveIBeenPwned "range" API).
// Only the first 5 characters of the password's SHA-1 hash leave the phone; the
// service answers with every leaked hash that starts with them and the match is
// made here. If the service cannot be reached the password is allowed, so a slow
// or down service never stops anyone from changing their password.
// SHA-1 is written out here because Hermes has no crypto.subtle and the app has no
// native crypto module; the website uses the same rules (lib/pwnedPassword.ts there).

export const LEAKED_PASSWORD_MESSAGE =
  'This password has appeared in a data leak, so attackers already know it. Please choose a different password.'

function utf8(text: string): number[] {
  const out: number[] = []
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1)
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00)
        i++
      }
    }
    if (c < 0x80) out.push(c)
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63))
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
  }
  return out
}

export function sha1Hex(text: string): string {
  const bytes = utf8(text)
  const bitLength = bytes.length * 8
  bytes.push(0x80)
  while (bytes.length % 64 !== 56) bytes.push(0)
  const hi = Math.floor(bitLength / 0x100000000)
  const lo = bitLength >>> 0
  bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255)
  bytes.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255)

  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0
  const w = new Array<number>(80)
  const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n))
  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4
      w[i] = (bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]
    }
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1)
    let a = h0, b = h1, c = h2, d = h3, e = h4
    for (let i = 0; i < 80; i++) {
      let f: number, k: number
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999 }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1 }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc }
      else { f = b ^ c ^ d; k = 0xca62c1d6 }
      const t = (rotl(a, 5) + f + e + k + w[i]) | 0
      e = d; d = c; c = rotl(b, 30); b = a; a = t
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0
  }
  return [h0, h1, h2, h3, h4].map((h) => (h >>> 0).toString(16).padStart(8, '0')).join('').toUpperCase()
}

/** How many times the password appears in known leaks: 0 if never, null if the check could not run. */
export async function leakedPasswordCount(password: string, timeoutMs = 4000): Promise<number | null> {
  if (!password) return 0
  try {
    const hash = sha1Hex(password)
    const prefix = hash.slice(0, 5)
    const rest = hash.slice(5)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
        headers: { 'Add-Padding': 'true' },
        signal: controller.signal,
      })
      if (!response.ok) return null
      const body = await response.text()
      for (const line of body.split('\n')) {
        const [suffix, count] = line.trim().split(':')
        if (suffix === rest) {
          const n = Number(count)
          return Number.isFinite(n) ? n : 0
        }
      }
      return 0
    } finally {
      clearTimeout(timer)
    }
  } catch {
    return null
  }
}

export async function isLeakedPassword(password: string): Promise<boolean> {
  const count = await leakedPasswordCount(password)
  return count !== null && count > 0
}
