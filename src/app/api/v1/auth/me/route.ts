import { fail, ok } from '@/server/api'
import { getPlatformAdminSession, getTenantContext } from '@/server/auth/session'
import { prisma } from '@/server/db'

/** Sesi efektif: tenant member ATAU platform admin (tanpa tenant). */
export const GET = async () => {
  const ctx = await getTenantContext()
  if (ctx) {
    const [tenant, branches, memberships, userRow] = await Promise.all([
      prisma.tenant.findUnique({
        where: { id: ctx.tenantId },
        include: { companies: { orderBy: { id: 'asc' }, take: 1 } },
      }),
      prisma.branch.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: { code: 'asc' } }),
      prisma.tenantUser.findMany({
        where: {
          userId: ctx.userId,
          isActive: true,
          tenant: { status: { notIn: ['SUSPENDED', 'CANCELLED'] } },
        },
        include: { tenant: { select: { id: true, name: true, slug: true } } },
        orderBy: { id: 'asc' },
      }),
      prisma.user.findUnique({ where: { id: ctx.userId }, select: { isPlatformAdmin: true, mfaEnabled: true } }),
    ])
    return ok({
      user: { id: ctx.userId, name: ctx.name, email: ctx.email, mfaEnabled: userRow?.mfaEnabled ?? false },
      isPlatformAdmin: userRow?.isPlatformAdmin ?? false,
      roles: ctx.roleCodes,
      roleNames: ctx.roleNames,
      permissions: [...ctx.permissions],
      tenant: {
        id: ctx.tenantId,
        name: ctx.tenantName,
        valuationMethod: tenant?.valuationMethod,
        aiEnabled: tenant?.aiEnabled,
        baseCurrency: tenant?.baseCurrency,
      },
      company: tenant?.companies?.[0] ?? null,
      branches,
      tenants: memberships.map((m) => m.tenant),
    })
  }

  const admin = await getPlatformAdminSession()
  if (admin) {
    return ok({
      user: { id: admin.id, name: admin.name, email: admin.email },
      isPlatformAdmin: true,
      roles: ['PLATFORM_ADMIN'],
      roleNames: ['Platform Administrator'],
      permissions: [],
      tenant: null,
      company: null,
      branches: [],
      tenants: [],
    })
  }

  return fail('UNAUTHORIZED', 'Authentication required', 401)
}
