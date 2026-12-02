import { NextRequest } from 'next/server'
import { z } from 'zod'
import bcrypt from 'bcryptjs'
import { prisma } from '@/server/db'
import { ok, fail, parseBody, rateLimitDistributed, audit, renderError } from '@/server/api'
import { createMfaChallenge, createSession, setSessionCookie } from '@/server/auth/session'

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  tenantSlug: z.string().optional(),
})

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get('x-forwarded-for') ?? 'local'
    await rateLimitDistributed(`login:${ip}`, 30, 60_000)
    const { email, password, tenantSlug } = await parseBody(req, loginSchema)

    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: {
        tenantMemberships: {
          where: {
            isActive: true,
            tenant: { status: { notIn: ['SUSPENDED', 'CANCELLED'] } },
          },
          include: { tenant: true },
          orderBy: { id: 'asc' },
        },
      },
    })

    if (!user || !user.isActive) {
      await audit(null, 'LOGIN_FAILED', 'User', undefined, { email })
      return fail('UNAUTHORIZED', 'Invalid email or password', 401)
    }

    const valid = await bcrypt.compare(password, user.passwordHash)
    if (!valid) {
      await audit(null, 'LOGIN_FAILED', 'User', user.id, { email })
      return fail('UNAUTHORIZED', 'Invalid email or password', 401)
    }

    const memberships = user.tenantMemberships
    const selected = tenantSlug
      ? memberships.find((m) => m.tenant.slug === tenantSlug)
      : memberships[0]

    // Non-platform user without any active tenant membership
    if (!selected && !user.isPlatformAdmin) {
      await audit(null, 'LOGIN_FAILED', 'User', user.id, { email, reason: 'no_active_tenant' })
      return fail('UNAUTHORIZED', 'Invalid email or password', 401)
    }

    // FR-001: MFA challenge — password benar + MFA aktif → minta kode TOTP sebelum sesi dibuat
    if (user.mfaEnabled && user.mfaSecret) {
      const challenge = await createMfaChallenge(user.id, selected?.tenantId)
      return ok({ mfaRequired: true, challenge })
    }

    // Platform Admin login without tenant membership
    if (!selected && user.isPlatformAdmin) {
      const token = await createSession(
        { uid: user.id, tid: null, tuid: null },
        { ip, device: req.headers.get('user-agent') ?? undefined },
      )
      await setSessionCookie(token)
      await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
      await audit(null, 'LOGIN', 'User', user.id, { platformAdmin: true })
      return ok({
        user: { name: user.name, email: user.email },
        isPlatformAdmin: true,
        tenant: null,
        tenants: [],
      })
    }

    const activeMembership = selected!
    const token = await createSession(
      { uid: user.id, tid: activeMembership.tenantId, tuid: activeMembership.id },
      { ip, device: req.headers.get('user-agent') ?? undefined },
    )
    await setSessionCookie(token)
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
    await audit(null, 'LOGIN', 'User', user.id, { tenant: activeMembership.tenant.slug })

    return ok({
      user: { name: user.name, email: user.email },
      isPlatformAdmin: user.isPlatformAdmin,
      tenant: { id: activeMembership.tenant.id, name: activeMembership.tenant.name, slug: activeMembership.tenant.slug },
      tenants: memberships.map((m) => ({ id: m.tenant.id, name: m.tenant.name, slug: m.tenant.slug })),
    })
  } catch (e: unknown) {
    return renderError(e)
  }
}
