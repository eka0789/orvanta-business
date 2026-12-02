import { z } from 'zod'
import { withTenant, ok, fail, parseBody, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'

export const GET = withTenant(async (_req, ctx, params) => {
  requirePermission(ctx, 'products.view')
  const product = await prisma.product.findFirst({
    where: { id: params.id, tenantId: ctx.tenantId },
    include: { category: true, baseUnit: true, prices: true },
  })
  if (!product) return fail('NOT_FOUND', 'Product not found', 404)
  const balances = await prisma.stockBalance.findMany({
    where: { tenantId: ctx.tenantId, productId: product.id },
    include: { warehouse: { select: { code: true, name: true } } },
  })
  return ok({ ...product, balances })
})

const updateSchema = z.object({
  name: z.string().min(2).max(200).optional(),
  categoryId: z.string().nullable().optional(),
  baseUnitId: z.string().optional(),
  barcode: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  minStock: z.number().nonnegative().optional(),
  maxStock: z.number().nonnegative().optional(),
  reorderPoint: z.number().nonnegative().optional(),
  defaultPrice: z.number().nonnegative().optional(),
})

export const PATCH = withTenant(async (req, ctx, params) => {
  requirePermission(ctx, 'products.update')
  const body = await parseBody(req, updateSchema)
  const existing = await prisma.product.findFirst({ where: { id: params.id, tenantId: ctx.tenantId } })
  if (!existing) return fail('NOT_FOUND', 'Product not found', 404)
  if (body.categoryId) {
    const category = await prisma.productCategory.findFirst({ where: { id: body.categoryId, tenantId: ctx.tenantId } })
    if (!category) return fail('NOT_FOUND', 'Category not found', 404)
  }
  if (body.baseUnitId) {
    const unit = await prisma.unit.findFirst({ where: { id: body.baseUnitId, tenantId: ctx.tenantId } })
    if (!unit) return fail('NOT_FOUND', 'Unit not found', 404)
  }
  const updated = await prisma.product.update({ where: { id: existing.id }, data: body, include: { category: true, baseUnit: true } })
  await audit(ctx, 'UPDATE', 'Product', existing.id, body)
  return ok(updated)
})

export const DELETE = withTenant(async (_req, ctx, params) => {
  requirePermission(ctx, 'products.delete')
  const existing = await prisma.product.findFirst({
    where: { id: params.id, tenantId: ctx.tenantId },
    include: { _count: { select: { salesOrderItems: true, purchaseOrderItems: true, stockMovements: true } } },
  })
  if (!existing) return fail('NOT_FOUND', 'Product not found', 404)
  // business rule: products used in transactions are deactivated, not deleted (ledger integrity)
  const used = existing._count.salesOrderItems + existing._count.purchaseOrderItems + existing._count.stockMovements > 0
  if (used) {
    const updated = await prisma.product.update({ where: { id: existing.id }, data: { status: 'INACTIVE' } })
    await audit(ctx, 'DEACTIVATE', 'Product', existing.id, { reason: 'used in transactions' })
    return ok({ deactivated: true, product: updated })
  }
  await prisma.product.delete({ where: { id: existing.id } })
  await audit(ctx, 'DELETE', 'Product', existing.id)
  return ok({ deleted: true })
})
