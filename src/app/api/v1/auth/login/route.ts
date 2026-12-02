import { NextRequest } from 'next/server'
import { z } from 'zod'
import bcrypt from 'bcryptjs'
import { prisma } from '@/server/db'
import { ok, fail, parseBody, rateLimit, audit, renderError } from '@/server/api'
import { createMfaChallenge, createSession, setSessionCookie, type SessionPayload } from '@/server/auth/session'

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
})

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for') ?? 'local'
    rateLimit(`login:${ip}`, 30, 60_000) // 30 attempts/min per IP
    const { email, password } = await parseBody(req, loginSchema)

    const membership = await prisma.tenantUser.findFirst({
      where: { user: { email: email.toLowerCase() }, isActive: true },
      include: {
        tenant: true,
        user: true,
      },
    })
    if (
      !membership ||
      !membership.user.isActive ||
      membership.tenant.status === 'SUSPENDED' ||
      membership.tenant.status === 'CANCELLED'
    ) {
      await audit(null, 'LOGIN_FAILED', 'User', undefined, { email })
      return fail('UNAUTHORIZED', 'Invalid email or password', 401)
    }
    const valid = await bcrypt.compare(password, membership.user.passwordHash)
    if (!valid) {
      await audit(null, 'LOGIN_FAILED', 'User', membership.userId, { email })
      return fail('UNAUTHORIZED', 'Invalid email or password', 401)
    }

    // FR-001: MFA challenge — password benar + MFA aktif → minta kode TOTP sebelum sesi dibuat
    if (membership.user.mfaEnabled && membership.user.mfaSecret) {
      const challenge = await createMfaChallenge(membership.userId)
      return ok({ mfaRequired: true, challenge })
    }

    const payload: SessionPayload = { uid: membership.userId, tid: membership.tenantId, tuid: membership.id }
    const token = await createSession(payload, { ip, device: req.headers.get('user-agent') ?? undefined })
    await setSessionCookie(token)
    await prisma.user.update({ where: { id: membership.userId }, data: { lastLoginAt: new Date() } })
    await audit(null, 'LOGIN', 'User', membership.userId, { tenant: membership.tenant.slug })

    return ok({ user: { name: membership.user.name, email: membership.user.email }, tenant: { name: membership.tenant.name, slug: membership.tenant.slug } })
  } catch (e: unknown) {
    return renderError(e)
  }
}
