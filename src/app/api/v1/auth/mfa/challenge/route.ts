import { NextRequest } from 'next/server'
import { z } from 'zod'
import { ok, parseBody, rateLimitDistributed, fail, renderError, audit } from '@/server/api'
import { prisma } from '@/server/db'
import { verifyTotp } from '@/server/auth/totp'
import { createSession, setSessionCookie, verifyMfaChallenge } from '@/server/auth/session'

const schema = z.object({ challenge: z.string(), code: z.string().length(6) })

/** Langkah ke-2 login MFA: tukar challenge + kode TOTP menjadi sesi penuh (tenant atau platform admin). */
export const POST = async (req: NextRequest) => {
  try {
    const ip = req.headers.get('x-forwarded-for') ?? 'local'
    await rateLimitDistributed('mfa:' + ip, 10, 60_000)
    const { challenge, code } = await parseBody(req, schema)
    let parsed: { uid: string; tid?: string }
    try {
      parsed = await verifyMfaChallenge(challenge)
    } catch {
      return fail('VALIDATION_ERROR', 'Challenge kedaluwarsa — login ulang', 422)
    }
    const user = await prisma.user.findUnique({ where: { id: parsed.uid } })
    if (!user || !user.isActive || !user.mfaEnabled || !user.mfaSecret) {
      return fail('UNAUTHORIZED', 'MFA tidak aktif untuk akun ini', 401)
    }
    if (!verifyTotp(user.mfaSecret, code)) return fail('UNAUTHORIZED', 'Kode TOTP salah', 401)

    const membership = await prisma.tenantUser.findFirst({
      where: {
        userId: user.id,
        isActive: true,
        ...(parsed.tid ? { tenantId: parsed.tid } : {}),
        tenant: { status: { notIn: ['SUSPENDED', 'CANCELLED'] } },
      },
      include: { tenant: true },
      orderBy: { id: 'asc' },
    })

    if (!membership && user.isPlatformAdmin) {
      const token = await createSession(
        { uid: user.id, tid: null, tuid: null },
        { ip, device: req.headers.get('user-agent') ?? undefined },
      )
      await setSessionCookie(token)
      await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
      await audit(null, 'LOGIN_MFA', 'User', user.id, { platformAdmin: true })
      return ok({ mfaVerified: true, isPlatformAdmin: true })
    }

    if (!membership) {
      return fail('UNAUTHORIZED', 'Tidak ada membership tenant aktif', 401)
    }
    const token = await createSession(
      { uid: user.id, tid: membership.tenantId, tuid: membership.id },
      { ip, device: req.headers.get('user-agent') ?? undefined },
    )
    await setSessionCookie(token)
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
    await audit(null, 'LOGIN_MFA', 'User', user.id, { tenant: membership.tenant.slug })
    return ok({
      mfaVerified: true,
      isPlatformAdmin: user.isPlatformAdmin,
      tenant: { id: membership.tenant.id, name: membership.tenant.name, slug: membership.tenant.slug },
    })
  } catch (e) {
    return renderError(e)
  }
}
