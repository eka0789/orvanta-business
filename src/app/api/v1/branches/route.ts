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
    include: {
      _count: { select: { warehouses: true } },
      warehouses: { select: { id: true, code: true, name: true, isActive: true }, orderBy: { code: 'asc' } },
    },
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

const updateBranchSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(2).max(120).optional(),
  address: z.string().max(300).optional().nullable(),
  isActive: z.boolean().optional(),
  isCentral: z.boolean().optional(),
})

export const PUT = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'settings.manage')
  const body = await parseBody(req, updateBranchSchema)
  const existing = await prisma.branch.findFirst({ where: { id: body.id, tenantId: ctx.tenantId } })
  if (!existing) return fail('NOT_FOUND', 'Branch not found', 404)

  const updated = await prisma.branch.update({
    where: { id: existing.id },
    data: {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.address !== undefined ? { address: body.address } : {}),
      ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
      ...(body.isCentral !== undefined ? { isCentral: body.isCentral } : {}),
    },
  })
  await audit(ctx, 'UPDATE', 'Branch', updated.id, { code: updated.code, isActive: updated.isActive })
  return ok(updated)
})

const createWarehouseSchema = z.object({
  branchId: z.string().min(1),
  code: z.string().min(2).max(20),
  name: z.string().min(2).max(120),
})

/** Tambah gudang baru pada cabang tenant ini. */
export const PATCH = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'settings.manage')
  const body = await parseBody(req, createWarehouseSchema)
  const branch = await prisma.branch.findFirst({ where: { id: body.branchId, tenantId: ctx.tenantId } })
  if (!branch) return fail('NOT_FOUND', 'Branch not found', 404)

  const code = body.code.toUpperCase()
  const exists = await prisma.warehouse.findUnique({
    where: { tenantId_code: { tenantId: ctx.tenantId, code } },
  })
  if (exists) return fail('CONFLICT', 'Warehouse code already exists', 409)

  const wh = await prisma.warehouse.create({
    data: {
      tenantId: ctx.tenantId,
      branchId: branch.id,
      code,
      name: body.name,
    },
  })
  await audit(ctx, 'CREATE', 'Warehouse', wh.id, { code: wh.code, branchId: branch.id })
  return ok(wh, 201)
})
