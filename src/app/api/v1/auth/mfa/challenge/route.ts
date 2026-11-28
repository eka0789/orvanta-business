import { NextRequest } from 'next/server'
import { z } from 'zod'
import { ok, parseBody, rateLimit, fail } from '@/server/api'
import { prisma } from '@/server/db'
import { verifyTotp } from '@/server/auth/totp'
import { jwtVerify } from 'jose'

const schema = z.object({ challenge: z.string(), code: z.string().length(6) })

/** Langkah ke-2 login MFA: tukar challenge + kode TOTP menjadi sesi penuh. */
export const POST = async (req: NextRequest) => {
  try {
    rateLimit('mfa:' + (req.headers.get('x-forwarded-for') ?? 'local'), 10, 60_000)
    const { challenge, code } = await parseBody(req, schema)
    const secret = new TextEncoder().encode(process.env.AUTH_SECRET || 'dev-secret-change-me')
    let uid: string
    try {
      const { payload } = await jwtVerify(challenge, secret)
      if (payload.kind !== 'mfa') throw new Error('bad kind')
      uid = payload.uid as string
    } catch {
      return fail('VALIDATION_ERROR', 'Challenge kedaluwarsa — login ulang', 422)
    }
    const user = await prisma.user.findUnique({ where: { id: uid } })
    if (!user || !user.isActive || !user.mfaEnabled || !user.mfaSecret) {
      return fail('UNAUTHORIZED', 'MFA tidak aktif untuk akun ini', 401)
    }
    if (!verifyTotp(user.mfaSecret, code)) return fail('UNAUTHORIZED', 'Kode TOTP salah', 401)

    const membership = await prisma.tenantUser.findFirst({
      where: { userId: user.id, isActive: true },
      include: { tenant: true },
    })
    if (!membership || membership.tenant.status === 'SUSPENDED') {
      return fail('UNAUTHORIZED', 'Tidak ada membership tenant aktif', 401)
    }
    const { createSession: create, setSessionCookie: set } = await import('@/server/auth/session')
    const token = await create({ uid: user.id, tid: membership.tenantId, tuid: membership.id }, {
      ip: req.headers.get('x-forwarded-for') ?? 'local',
      device: req.headers.get('user-agent') ?? undefined,
    })
    await set(token)
    return ok({ mfaVerified: true })
  } catch (e) {
    return fail('INTERNAL', 'Gagal verifikasi MFA', 500)
  }
}
