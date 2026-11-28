import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, parseQuery, audit, withIdempotency } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { postPurchaseReturn } from '@/server/services/return-service'

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
})

export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'purchasing.view')
  const q = parseQuery(req, listQuery)
  const where = { tenantId: ctx.tenantId }
  const [total, items] = await Promise.all([
    prisma.purchaseReturn.count({ where }),
    prisma.purchaseReturn.findMany({
      where, orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      include: {
        invoice: { select: { code: true, supplier: { select: { code: true, name: true } } } },
        warehouse: { select: { code: true, name: true } },
        items: { include: { product: { select: { code: true, name: true } } } },
      },
    }),
  ])
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})

const createSchema = z.object({
  invoiceId: z.string(),
  reason: z.string().min(3).max(300),
  returnDate: z.string().optional(),
  warehouseId: z.string().optional(),
  lines: z.array(z.object({ invoiceItemId: z.string(), qty: z.number().positive() })).min(1).max(100),
})

export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'purchasing.invoice.post')
  const body = await parseBody(req, createSchema)
  const { result } = await withIdempotency(ctx, req, '/api/v1/purchases/returns', async () => {
    return prisma.$transaction(async (tx) => postPurchaseReturn(tx, ctx, {
      invoiceId: body.invoiceId,
      reason: body.reason,
      returnDate: body.returnDate ? new Date(body.returnDate) : undefined,
      warehouseId: body.warehouseId,
      lines: body.lines,
    }))
  })
  await audit(ctx, 'POST', 'PurchaseReturn', result.id, { code: result.code, invoice: body.invoiceId, total: String(result.total) })
  return ok(result, 201)
})
