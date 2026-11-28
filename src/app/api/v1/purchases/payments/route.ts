import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, parseQuery, audit, withIdempotency } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { postSupplierPayment } from '@/server/services/purchasing-service'

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
})

export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'purchasing.view')
  const q = parseQuery(req, listQuery)
  const where = { tenantId: ctx.tenantId }
  const [total, items] = await Promise.all([
    prisma.supplierPayment.count({ where }),
    prisma.supplierPayment.findMany({
      where, orderBy: { paymentDate: 'desc' },
      skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      include: { supplier: { select: { code: true, name: true } }, allocations: { include: { invoice: { select: { code: true } } } } },
    }),
  ])
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})

const createSchema = z.object({
  supplierId: z.string(),
  method: z.enum(['CASH', 'BANK_TRANSFER', 'OTHER']).default('BANK_TRANSFER'),
  paymentAccountId: z.string(),
  amount: z.number().positive(),
  paymentDate: z.string().optional(),
  reference: z.string().optional().nullable(),
  allocations: z.array(z.object({ invoiceId: z.string(), amount: z.number().positive() })).min(1),
})

export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'purchasing.payment.create')
  const body = await parseBody(req, createSchema)
  const { result } = await withIdempotency(ctx, req, '/api/v1/purchases/payments', async () => {
    return prisma.$transaction(async (tx) => postSupplierPayment(tx, ctx, { ...body, paymentDate: body.paymentDate ? new Date(body.paymentDate) : undefined }))
  })
  await audit(ctx, 'POST', 'SupplierPayment', result.id, { code: result.code, amount: body.amount })
  return ok(result, 201)
})
