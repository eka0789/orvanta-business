import { createHmac, randomBytes } from 'crypto'

/** RFC 6238 TOTP (SHA1, 30s, 6 digit) — implementasi standar tanpa dependency. */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function generateTotpSecret(length = 20): string {
  const bytes = randomBytes(length)
  let out = ''
  let bits = 0
  let value = 0
  for (const b of bytes) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch)
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

export function totpCode(secret: string, timeStep = Math.floor(Date.now() / 30_000)): string {
  const key = base32Decode(secret)
  const buf = Buffer.alloc(8)
  buf.writeUInt32BE(Math.floor(timeStep / 2 ** 32), 0)
  buf.writeUInt32BE(timeStep % 2 ** 32, 4)
  const hmac = createHmac('sha1', key).update(buf).digest()
  const offset = hmac[hmac.length - 1] & 0xf
  const code = ((hmac[offset] & 0x7f) << 24 | hmac[offset + 1] << 16 | hmac[offset + 2] << 8 | hmac[offset + 3]) % 1_000_000
  return String(code).padStart(6, '0')
}

/** Verifikasi dengan toleransi ±1 langkah waktu. */
export function verifyTotp(secret: string, code: string): boolean {
  const step = Math.floor(Date.now() / 30_000)
  for (const t of [step - 1, step, step + 1]) {
    if (totpCode(secret, t) === code.trim()) return true
  }
  return false
}

export function otpauthUrl(email: string, secret: string): string {
  return `otpauth://totp/Orvanta%20Business:${encodeURIComponent(email)}?secret=${secret}&issuer=Orvanta%20Business&algorithm=SHA1&digits=6&period=30`
}
