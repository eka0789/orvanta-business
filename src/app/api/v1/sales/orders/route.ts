import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { withTenant, ok, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { assertBranchAccess, warehouseBranchWhere } from '@/server/auth/branch-scope'
import { prisma } from '@/server/db'
import { requireEntitlement } from '@/server/auth/entitlement'
import { nextDocNumber } from '@/server/services/numbering'
import { computeItemTotals, sumTotals } from '@/server/services/doc-math'
import { assertCreditLimit } from '@/server/services/sales-service'
import { D, DOC_TYPE } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.string().optional(),
  customerId: z.string().optional(),
  search: z.string().optional(),
})

export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'sales.view')
  const q = parseQuery(req, listQuery)
  const where: Prisma.SalesOrderWhereInput = {
    tenantId: ctx.tenantId,
    ...warehouseBranchWhere(ctx),
    ...(q.status ? { status: q.status } : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.search ? { OR: [{ code: { contains: q.search } }, { customer: { name: { contains: q.search } } }] } : {}),
  }
  const [total, items] = await Promise.all([
    prisma.salesOrder.count({ where }),
    prisma.salesOrder.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: { customer: { select: { code: true, name: true } }, warehouse: { select: { code: true, name: true } }, _count: { select: { deliveries: true, invoices: true } } },
    }),
  ])
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})

const createSchema = z.object({
  customerId: z.string(),
  warehouseId: z.string(),
  orderDate: z.string().optional(),
  paymentType: z.enum(['CASH', 'CREDIT']).default('CREDIT'),
  notes: z.string().optional().nullable(),
  items: z.array(z.object({
    productId: z.string(),
    qty: z.number().positive(),
    price: z.number().nonnegative(),
    discountPercent: z.number().min(0).max(100).default(0),
    taxRatePercent: z.number().min(0).max(100).default(0),
  })).min(1).max(200),
})

export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'sales.order.create')
  await requireEntitlement(ctx.tenantId, 'sales')
  const body = await parseBody(req, createSchema)

  const so = await prisma.$transaction(async (tx) => {
    const uniqueProductIds = [...new Set(body.items.map((i) => i.productId))]
    const [customer, warehouse, validProducts] = await Promise.all([
      tx.customer.findFirst({ where: { id: body.customerId, tenantId: ctx.tenantId } }),
      tx.warehouse.findFirst({ where: { id: body.warehouseId, tenantId: ctx.tenantId } }),
      tx.product.findMany({ where: { id: { in: uniqueProductIds }, tenantId: ctx.tenantId }, select: { id: true } }),
    ])
    if (!customer) throw new BusinessError('NOT_FOUND', 'Customer not found')
    if (!warehouse) throw new BusinessError('NOT_FOUND', 'Warehouse not found')
    assertBranchAccess(ctx, warehouse.branchId)
    if (validProducts.length !== uniqueProductIds.length) {
      throw new BusinessError('NOT_FOUND', 'One or more products not found in this tenant')
    }

    const items = body.items.map((i) => ({ ...i, ...computeItemTotals(i) }))
    const totals = sumTotals(items)

    // FR-005: credit limit — eksposur (AR outstanding + SO aktif) + SO baru ≤ creditLimit (0 = tanpa batas)
    if (body.paymentType === 'CREDIT') {
      await assertCreditLimit(tx, ctx.tenantId, customer.id, totals.total)
    }

    const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.SO)

    return tx.salesOrder.create({
      data: {
        tenantId: ctx.tenantId, code, customerId: body.customerId, warehouseId: body.warehouseId,
        orderDate: body.orderDate ? new Date(body.orderDate) : new Date(),
        paymentType: body.paymentType, notes: body.notes,
        subtotal: totals.subtotal, taxAmount: totals.taxAmount, total: totals.total,
        status: 'DRAFT', createdBy: ctx.userId,
        items: {
          create: items.map((i) => ({
            productId: i.productId, qty: D(i.qty), price: D(i.price),
            discountPercent: D(i.discountPercent), taxRatePercent: D(i.taxRatePercent),
            subtotal: i.subtotal, taxAmount: i.taxAmount, total: i.total,
          })),
        },
      },
      include: { items: true, customer: { select: { code: true, name: true } } },
    })
  })

  await audit(ctx, 'CREATE', 'SalesOrder', so.id, { code: so.code })
  return ok(so, 201)
})
