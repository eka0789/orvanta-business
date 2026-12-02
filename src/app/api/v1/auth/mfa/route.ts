import { NextRequest } from 'next/server'
import { z } from 'zod'
import { ok, parseBody, fail, renderError, rateLimitDistributed } from '@/server/api'
import { getTenantContext } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { generateTotpSecret, otpauthUrl, verifyTotp } from '@/server/auth/totp'

const ctxUser = async () => {
  const ctx = await getTenantContext()
  if (!ctx) return null
  return prisma.user.findUnique({ where: { id: ctx.userId } })
}

/** Status + setup MFA: menghasilkan secret baru hanya jika belum ada (tidak menimpa secret setup aktif). */
export const GET = async () => {
  try {
    const user = await ctxUser()
    if (!user) return fail('UNAUTHORIZED', 'Authentication required', 401)
    let secret = user.mfaSecret ?? ''
    if (!user.mfaEnabled && !secret) {
      secret = generateTotpSecret()
      await prisma.user.update({ where: { id: user.id }, data: { mfaSecret: secret } })
    }
    return ok({
      enabled: user.mfaEnabled,
      secret: user.mfaEnabled ? undefined : secret, // jangan tampilkan secret aktif
      otpauthUrl: user.mfaEnabled ? undefined : otpauthUrl(user.email, secret),
    })
  } catch (e) {
    return renderError(e)
  }
}

const verifySchema = z.object({ code: z.string().length(6) })

/** Aktivasi MFA (verify pertama). */
export const POST = async (req: NextRequest) => {
  try {
    const user = await ctxUser()
    if (!user) return fail('UNAUTHORIZED', 'Authentication required', 401)
    await rateLimitDistributed(`mfa-setup:${user.id}`, 10, 60_000)
    const { code } = await parseBody(req, verifySchema)
    if (!user.mfaSecret) return fail('VALIDATION_ERROR', 'Setup MFA belum dimulai', 422)
    if (!verifyTotp(user.mfaSecret, code)) return fail('VALIDATION_ERROR', 'Kode TOTP salah', 422)
    await prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: true } })
    return ok({ enabled: true })
  } catch (e) {
    return renderError(e)
  }
}

/** Nonaktifkan MFA (butuh kode valid). */
export const DELETE = async (req: NextRequest) => {
  try {
    const user = await ctxUser()
    if (!user) return fail('UNAUTHORIZED', 'Authentication required', 401)
    await rateLimitDistributed(`mfa-disable:${user.id}`, 10, 60_000)
    const { code } = await parseBody(req, verifySchema)
    if (!user.mfaSecret || !verifyTotp(user.mfaSecret, code)) return fail('VALIDATION_ERROR', 'Kode TOTP salah', 422)
    await prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: false, mfaSecret: null } })
    return ok({ enabled: false })
  } catch (e) {
    return renderError(e)
  }
}
