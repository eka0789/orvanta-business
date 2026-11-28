import { NextRequest } from 'next/server'
import { z } from 'zod'
import { createHash, randomBytes } from 'crypto'
import bcrypt from 'bcryptjs'
import { ok, parseBody, rateLimit, fail } from '@/server/api'
import { prisma } from '@/server/db'
import { getMailer } from '@/server/services/mailer'

/**
 * Password reset (FR-001): minta token via email (abstraction; CONSOLE di dev),
 * reset dengan token + password baru. Token disimpan sebagai SHA-256 hash, TTL 1 jam.
 */
const forgotSchema = z.object({ email: z.string().email() })

export const POST = async (req: NextRequest) => {
  try {
    rateLimit('forgot:' + (req.headers.get('x-forwarded-for') ?? 'local'), 10, 60_000)
    const { email } = await parseBody(req, forgotSchema)
    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } })
    // respons selalu ok (anti user-enumeration)
    const generic = { message: 'Jika email terdaftar, instruksi reset telah dikirim.' }
    if (!user || !user.isActive) return ok(generic)

    const token = randomBytes(32).toString('hex')
    await prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        expiresAt: new Date(Date.now() + 3600_000),
      },
    })
    const mailer = getMailer()
    const link = `${process.env.APP_URL ?? 'http://localhost:3100'}/reset-password?token=${token}`
    await mailer.send(user.email, 'Reset password Orvanta Business', `Klik tautan berikut (berlaku 1 jam): ${link}`)
    const result: Record<string, unknown> = { ...generic }
    // non-production: tampilkan token agar alur bisa diuji tanpa SMTP (tidak pernah di produksi)
    if (process.env.NODE_ENV !== 'production') result.devToken = token
    return ok(result)
  } catch (e) {
    return fail('INTERNAL', 'Gagal memproses', 500)
  }
}

const resetSchema = z.object({ token: z.string().min(20), password: z.string().min(8).max(72) })

export const PUT = async (req: NextRequest) => {
  try {
    rateLimit('reset:' + (req.headers.get('x-forwarded-for') ?? 'local'), 10, 60_000)
    const { token, password } = await parseBody(req, resetSchema)
    const row = await prisma.passwordResetToken.findUnique({
      where: { tokenHash: createHash('sha256').update(token).digest('hex') },
    })
    if (!row || row.usedAt || row.expiresAt < new Date()) {
      return fail('VALIDATION_ERROR', 'Token tidak valid atau kedaluwarsa', 422)
    }
    const passwordHash = await bcrypt.hash(password, 10)
    await prisma.$transaction([
      prisma.user.update({ where: { id: row.userId }, data: { passwordHash } }),
      prisma.passwordResetToken.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
      // keamanan: logout paksa semua sesi
      prisma.userSession.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ])
    return ok({ reset: true })
  } catch (e) {
    return fail('INTERNAL', 'Gagal reset password', 500)
  }
}
