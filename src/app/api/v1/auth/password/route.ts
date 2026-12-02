import { NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import { z } from 'zod'
import { createHash, randomBytes } from 'crypto'
import bcrypt from 'bcryptjs'
import { ok, parseBody, rateLimitDistributed, fail, renderError, audit } from '@/server/api'
import { getPlatformAdminSession, getTenantContext, revokeAllUserSessions } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { getMailer } from '@/server/services/mailer'

/**
 * Password reset & change (FR-001):
 *  - POST: minta token via email (TTL 1 jam)
 *  - PUT: reset dengan token + password baru
 *  - PATCH: ganti password user yang sedang login (verifikasi password saat ini)
 */
const forgotSchema = z.object({ email: z.string().email() })

export const POST = async (req: NextRequest) => {
  try {
    await rateLimitDistributed('forgot:' + (req.headers.get('x-forwarded-for') ?? 'local'), 10, 60_000)
    const { email } = await parseBody(req, forgotSchema)
    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } })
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
    if (process.env.NODE_ENV !== 'production') result.devToken = token
    return ok(result)
  } catch (e) {
    return renderError(e)
  }
}

const resetSchema = z.object({ token: z.string().min(20), password: z.string().min(8).max(72) })

export const PUT = async (req: NextRequest) => {
  try {
    await rateLimitDistributed('reset:' + (req.headers.get('x-forwarded-for') ?? 'local'), 10, 60_000)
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
      prisma.userSession.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ])
    return ok({ reset: true })
  } catch (e) {
    return renderError(e)
  }
}

const changeSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(72),
})

export const PATCH = async (req: NextRequest) => {
  try {
    const ctx = await getTenantContext()
    const admin = ctx ? null : await getPlatformAdminSession()
    const userId = ctx?.userId ?? admin?.id
    if (!userId) return fail('UNAUTHORIZED', 'Authentication required', 401)

    await rateLimitDistributed(`pw-change:${userId}`, 10, 60_000)
    const { currentPassword, newPassword } = await parseBody(req, changeSchema)
    if (currentPassword === newPassword) {
      return fail('VALIDATION_ERROR', 'Password baru harus berbeda dari password saat ini', 422)
    }

    const user = await prisma.user.findUnique({ where: { id: userId } })
    if (!user || !user.isActive) return fail('UNAUTHORIZED', 'User tidak aktif', 401)
    const valid = await bcrypt.compare(currentPassword, user.passwordHash)
    if (!valid) return fail('VALIDATION_ERROR', 'Password saat ini salah', 422)

    const passwordHash = await bcrypt.hash(newPassword, 10)
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash } })

    const store = await cookies()
    const currentToken = store.get('businessos_session')?.value
    await revokeAllUserSessions(user.id, currentToken)
    await audit(ctx, 'PASSWORD_CHANGE', 'User', user.id)
    return ok({ changed: true })
  } catch (e) {
    return renderError(e)
  }
}
