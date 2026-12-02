import { z } from 'zod'
import { withTenant, ok, fail, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'

const listQuery = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(50) })

export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'settings.view')
  const q = parseQuery(req, listQuery)
  const where = { tenantId: ctx.tenantId }
  const [total, items] = await Promise.all([
    prisma.department.count({ where }),
    prisma.department.findMany({
      where, orderBy: { code: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      include: { _count: { select: { employees: true } } },
    }),
  ])
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})

const createSchema = z.object({ code: z.string().min(2).max(30), name: z.string().min(2).max(120) })

export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'settings.manage')
  const body = await parseBody(req, createSchema)
  const exists = await prisma.department.findUnique({ where: { tenantId_code: { tenantId: ctx.tenantId, code: body.code } } })
  if (exists) return fail('CONFLICT', 'Department code already exists', 409)
  const dept = await prisma.department.create({ data: { tenantId: ctx.tenantId, code: body.code, name: body.name } })
  await audit(ctx, 'CREATE', 'Department', dept.id, { code: dept.code })
  return ok(dept, 201)
})

const patchSchema = z.object({ id: z.string(), name: z.string().min(2).optional(), isActive: z.boolean().optional() })

export const PATCH = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'settings.manage')
  const body = await parseBody(req, patchSchema)
  const dept = await prisma.department.findFirst({ where: { id: body.id, tenantId: ctx.tenantId } })
  if (!dept) return fail('NOT_FOUND', 'Department not found', 404)
  const updated = await prisma.department.update({ where: { id: dept.id }, data: { name: body.name, isActive: body.isActive } })
  await audit(ctx, 'UPDATE', 'Department', dept.id)
  return ok(updated)
})
