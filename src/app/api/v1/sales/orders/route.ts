import { NextRequest } from 'next/server'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { withTenant, ok, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { requireEntitlement } from '@/server/auth/entitlement'
import { nextDocNumber } from '@/server/services/numbering'
import { computeItemTotals, sumTotals } from '@/server/services/doc-math'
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
    const [customer, warehouse] = await Promise.all([
      tx.customer.findFirst({ where: { id: body.customerId, tenantId: ctx.tenantId } }),
      tx.warehouse.findFirst({ where: { id: body.warehouseId, tenantId: ctx.tenantId } }),
    ])
    if (!customer) throw new BusinessError('NOT_FOUND', 'Customer not found')
    if (!warehouse) throw new BusinessError('NOT_FOUND', 'Warehouse not found')

    // FR-005: credit limit — eksposur (AR outstanding + SO aktif) + SO baru ≤ creditLimit (0 = tanpa batas)
    if (Number(customer.creditLimit) > 0) {
      const openInv = await tx.salesInvoice.aggregate({
        _sum: { total: true, paidAmount: true, returnedAmount: true },
        where: { tenantId: ctx.tenantId, customerId: customer.id, status: { in: ['POSTED', 'PARTIALLY_PAID'] } },
      })
      const openSo = await tx.salesOrder.aggregate({
        _sum: { total: true },
        where: { tenantId: ctx.tenantId, customerId: customer.id, status: { in: ['CONFIRMED', 'PARTIALLY_DELIVERED'] } },
      })
      const exposure = new Prisma.Decimal(openInv._sum.total ?? 0)
        .minus(new Prisma.Decimal(openInv._sum.paidAmount ?? 0))
        .minus(new Prisma.Decimal(openInv._sum.returnedAmount ?? 0))
        .plus(new Prisma.Decimal(openSo._sum.total ?? 0))
      const itemsTotal = body.items.reduce((a, i) => a + i.qty * i.price, 0)
      if (exposure.plus(itemsTotal).gt(customer.creditLimit)) {
        throw new BusinessError('CREDIT_LIMIT_EXCEEDED', `Credit limit ${customer.creditLimit.toFixed(2)} terlampaui: eksposur ${exposure.toFixed(2)} + order baru ${itemsTotal.toFixed(2)}`)
      }
    }

    const items = body.items.map((i) => ({ ...i, ...computeItemTotals(i) }))
    const totals = sumTotals(items)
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
