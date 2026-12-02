import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { withTenant, ok, parseQuery } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { warehouseBranchWhere } from '@/server/auth/branch-scope'
import { prisma } from '@/server/db'

const listQuery = z.object({
  search: z.string().optional(),
  warehouseId: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
})

export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'inventory.view')
  const q = parseQuery(req, listQuery)
  const where: Prisma.StockBalanceWhereInput = {
    tenantId: ctx.tenantId,
    ...warehouseBranchWhere(ctx),
    ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
    ...(q.search ? { product: { OR: [{ code: { contains: q.search } }, { name: { contains: q.search } }] } } : {}),
  }
  const [total, items] = await Promise.all([
    prisma.stockBalance.count({ where }),
    prisma.stockBalance.findMany({
      where,
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      orderBy: [{ product: { code: 'asc' } }],
      include: { product: { select: { code: true, name: true, minStock: true, reorderPoint: true, baseUnitId: true } }, warehouse: { select: { code: true, name: true } } },
    }),
  ])
  return ok({
    items: items.map((b) => ({
      ...b,
      available: new Prisma.Decimal(b.qtyOnHand).minus(new Prisma.Decimal(b.qtyReserved)).toFixed(4),
      valuation: new Prisma.Decimal(b.qtyOnHand).times(new Prisma.Decimal(b.avgCost)).toFixed(2),
    })),
    pagination: { page: q.page, pageSize: q.pageSize, total },
  })
})
