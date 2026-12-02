import { z } from 'zod'
import { withTenant, ok, fail, parseBody, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { requireWithinPlanLimits } from '@/server/auth/entitlement'
import { prisma } from '@/server/db'

export const GET = withTenant(async (_req, ctx) => {
  requirePermission(ctx, 'settings.view')
  const branches = await prisma.branch.findMany({
    where: {
      tenantId: ctx.tenantId,
      ...(ctx.branchIds && ctx.branchIds.length > 0 ? { id: { in: ctx.branchIds } } : {}),
    },
    orderBy: { code: 'asc' },
    include: { _count: { select: { warehouses: true } } },
  })
  return ok({ items: branches })
})

const createSchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(2).max(120),
  address: z.string().max(300).optional().nullable(),
  isCentral: z.boolean().default(false),
})

export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'settings.manage')
  await requireWithinPlanLimits(ctx.tenantId, 'branch')
  const body = await parseBody(req, createSchema)
  const exists = await prisma.branch.findUnique({
    where: { tenantId_code: { tenantId: ctx.tenantId, code: body.code.toUpperCase() } },
  })
  if (exists) return fail('CONFLICT', 'Branch code already exists', 409)

  const branch = await prisma.branch.create({
    data: {
      tenantId: ctx.tenantId,
      code: body.code.toUpperCase(),
      name: body.name,
      address: body.address ?? null,
      isCentral: body.isCentral,
    },
  })
  await audit(ctx, 'CREATE', 'Branch', branch.id, { code: branch.code })
  return ok(branch, 201)
})
