import { fail, ok } from '@/server/api'
import { getPlatformAdminSession, getTenantContext } from '@/server/auth/session'
import { prisma } from '@/server/db'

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
    })
  }

  return fail('UNAUTHORIZED', 'Authentication required', 401)
}
