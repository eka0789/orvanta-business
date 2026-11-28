import { ok } from '@/server/api'
import { getTenantContext } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { cookies } from 'next/headers'
import { jwtVerify } from 'jose'

/** Sesi efektif: tenant member ATAU platform admin (tanpa tenant). */
export const GET = async () => {
  const ctx = await getTenantContext()
  if (ctx) {
    const tenant = await prisma.tenant.findUnique({
      where: { id: ctx.tenantId },
      include: { companies: { orderBy: { id: 'asc' }, take: 1 } },
    })
    const branches = await prisma.branch.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: { code: 'asc' } })
    return ok({
      user: { id: ctx.userId, name: ctx.name, email: ctx.email },
      isPlatformAdmin: false,
      roles: ctx.roleCodes,
      roleNames: ctx.roleNames,
      permissions: [...ctx.permissions],
      tenant: { id: ctx.tenantId, name: ctx.tenantName, valuationMethod: tenant?.valuationMethod, aiEnabled: tenant?.aiEnabled },
      company: tenant?.companies?.[0] ?? null,
      branches,
    })
  }

  // platform admin (login valid, tanpa tenant membership)
  const store = await cookies()
  const token = store.get('businessos_session')?.value
  if (token) {
    try {
      const secret = new TextEncoder().encode(process.env.AUTH_SECRET || 'dev-secret-change-me')
      const { payload } = await jwtVerify(token, secret)
      const user = await prisma.user.findUnique({ where: { id: payload.uid as string } })
      if (user?.isPlatformAdmin && user.isActive) {
        return ok({
          user: { id: user.id, name: user.name, email: user.email },
          isPlatformAdmin: true,
          roles: ['PLATFORM_ADMIN'],
          roleNames: ['Platform Administrator'],
          permissions: [],
          tenant: null,
          company: null,
          branches: [],
        })
      }
    } catch { /* invalid token → 401 */ }
  }
  return ok({ error: 'UNAUTHORIZED' }, 401)
}
