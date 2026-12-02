import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { withTenant, ok, parseQuery } from '@/server/api'
import { requireAnyPermission } from '@/server/auth/session'
import { prisma } from '@/server/db'

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  action: z.string().optional(),
  entity: z.string().optional(),
  search: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
})

/** Tenant-scoped audit log viewer for Owner, Director, Finance Manager, and Auditor. */
export const GET = withTenant(async (req, ctx) => {
  requireAnyPermission(ctx, ['settings.view', 'finance.view', 'users.manage'])
  const q = parseQuery(req, querySchema)

  const createdAtFilter: Prisma.DateTimeFilter = {}
  if (q.from) {
    const d = new Date(q.from)
    if (!Number.isNaN(d.getTime())) createdAtFilter.gte = d
  }
  if (q.to) {
    const d = new Date(q.to)
    if (!Number.isNaN(d.getTime())) {
      d.setHours(23, 59, 59, 999)
      createdAtFilter.lte = d
    }
  }

  const where: Prisma.AuditLogWhereInput = {
    tenantId: ctx.tenantId,
    ...(q.action ? { action: q.action } : {}),
    ...(q.entity ? { entity: q.entity } : {}),
    ...(Object.keys(createdAtFilter).length > 0 ? { createdAt: createdAtFilter } : {}),
    ...(q.search
      ? {
          OR: [
            { action: { contains: q.search } },
            { entity: { contains: q.search } },
            { entityId: { contains: q.search } },
            { user: { name: { contains: q.search } } },
            { user: { email: { contains: q.search } } },
          ],
        }
      : {}),
  }

  const [total, items] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: {
        user: { select: { name: true, email: true } },
      },
    }),
  ])

  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})
