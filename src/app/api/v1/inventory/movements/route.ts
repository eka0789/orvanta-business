import { NextRequest } from 'next/server'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { withTenant, ok, parseQuery } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'

const listQuery = z.object({
  productId: z.string().optional(),
  warehouseId: z.string().optional(),
  type: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
})

/** Immutable stock movement ledger (stock card source). */
export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'inventory.view')
  const q = parseQuery(req, listQuery)
  const where: Prisma.StockMovementWhereInput = {
    tenantId: ctx.tenantId,
    ...(q.productId ? { productId: q.productId } : {}),
    ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
    ...(q.type ? { type: q.type } : {}),
    ...(q.from || q.to ? { movedAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
  }
  const [total, items] = await Promise.all([
    prisma.stockMovement.count({ where }),
    prisma.stockMovement.findMany({
      where,
      orderBy: { movedAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: {
        product: { select: { code: true, name: true } },
        warehouse: { select: { code: true, name: true } },
      },
    }),
  ])
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})
