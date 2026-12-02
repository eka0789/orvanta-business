import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { withTenant, ok, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { assertBranchAccess, warehouseBranchWhere } from '@/server/auth/branch-scope'
import { prisma } from '@/server/db'
import { requireEntitlement } from '@/server/auth/entitlement'
import { nextDocNumber } from '@/server/services/numbering'
import { computeItemTotals, sumTotals } from '@/server/services/doc-math'
import { postGoodsReceipt, postSupplierInvoiceFromOrder } from '@/server/services/purchasing-service'
import { D, DOC_TYPE } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.string().optional(),
  supplierId: z.string().optional(),
  search: z.string().optional(),
})

export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'purchasing.view')
  const q = parseQuery(req, listQuery)
  const where: Prisma.PurchaseOrderWhereInput = {
    tenantId: ctx.tenantId,
    ...warehouseBranchWhere(ctx),
    ...(q.status ? { status: q.status } : {}),
    ...(q.supplierId ? { supplierId: q.supplierId } : {}),
    ...(q.search ? { OR: [{ code: { contains: q.search } }, { supplier: { name: { contains: q.search } } }] } : {}),
  }
  const [total, items] = await Promise.all([
    prisma.purchaseOrder.count({ where }),
    prisma.purchaseOrder.findMany({
      where, orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      include: { supplier: { select: { code: true, name: true } }, warehouse: { select: { code: true, name: true } }, goodsReceipts: { select: { id: true, code: true, status: true } } },
    }),
  ])
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})

const createSchema = z.object({
  supplierId: z.string(),
  warehouseId: z.string(),
  fromRequestId: z.string().optional().nullable(),
  expectedDate: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  items: z.array(z.object({
    productId: z.string(), qty: z.number().positive(), price: z.number().nonnegative(),
    discountPercent: z.number().min(0).max(100).default(0), taxRatePercent: z.number().min(0).max(100).default(0),
  })).min(1).max(200),
})

export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'purchasing.order.create')
  await requireEntitlement(ctx.tenantId, 'purchasing')
  const body = await parseBody(req, createSchema)

  const po = await prisma.$transaction(async (tx) => {
    const uniqueProductIds = [...new Set(body.items.map((i) => i.productId))]
    const [supplier, warehouse, validProducts] = await Promise.all([
      tx.supplier.findFirst({ where: { id: body.supplierId, tenantId: ctx.tenantId } }),
      tx.warehouse.findFirst({ where: { id: body.warehouseId, tenantId: ctx.tenantId } }),
      tx.product.findMany({ where: { id: { in: uniqueProductIds }, tenantId: ctx.tenantId }, select: { id: true } }),
    ])
    if (!supplier) throw new BusinessError('NOT_FOUND', 'Supplier not found')
    if (!warehouse) throw new BusinessError('NOT_FOUND', 'Warehouse not found')
    assertBranchAccess(ctx, warehouse.branchId)
    if (validProducts.length !== uniqueProductIds.length) {
      throw new BusinessError('NOT_FOUND', 'One or more products not found in this tenant')
    }

    const items = body.items.map((i) => ({ ...i, ...computeItemTotals(i) }))
    const totals = sumTotals(items)
    const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.PO)

    const created = await tx.purchaseOrder.create({
      data: {
        tenantId: ctx.tenantId, code, supplierId: body.supplierId, warehouseId: body.warehouseId,
        orderDate: new Date(),
        expectedDate: body.expectedDate ? new Date(body.expectedDate) : undefined,
        notes: body.notes, status: 'DRAFT', createdBy: ctx.userId,
        subtotal: totals.subtotal, taxAmount: totals.taxAmount, total: totals.total,
        items: {
          create: items.map((i) => ({
            productId: i.productId, qty: D(i.qty), price: D(i.price),
            discountPercent: D(i.discountPercent), taxRatePercent: D(i.taxRatePercent),
            subtotal: i.subtotal, taxAmount: i.taxAmount, total: i.total,
          })),
        },
      },
      include: { items: { include: { product: { select: { code: true, name: true } } } } },
    })

    if (body.fromRequestId) {
      const pr = await tx.purchaseRequest.findFirst({ where: { id: body.fromRequestId, tenantId: ctx.tenantId } })
      if (!pr) throw new BusinessError('NOT_FOUND', 'Source purchase request not found')
      if (pr.status !== 'APPROVED') throw new BusinessError('BUSINESS_RULE', 'Source purchase request must be APPROVED')
      await tx.purchaseRequest.update({ where: { id: pr.id }, data: { status: 'CONVERTED' } })
    }
    return created
  })

  await audit(ctx, 'CREATE', 'PurchaseOrder', po.id, { code: po.code })
  return ok(po, 201)
})

const actionSchema = z.object({
  action: z.enum(['confirm', 'receive', 'invoice']),
  receiptLines: z.array(z.object({ purchaseOrderItemId: z.string(), qty: z.number().positive() })).optional(),
  supplierDocumentNo: z.string().optional(),
})

export const PUT = withTenant(async (req, ctx) => {
  const body = await parseBody(req, actionSchema.extend({ orderId: z.string() }))

  if (body.action === 'confirm') {
    requirePermission(ctx, 'purchasing.order.approve')
    const updated = await prisma.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.findFirst({ where: { id: body.orderId, tenantId: ctx.tenantId } })
      if (!po) throw new BusinessError('NOT_FOUND', 'Purchase order not found')
      if (po.status !== 'DRAFT') throw new BusinessError('BUSINESS_RULE', `Only DRAFT orders can be confirmed (current: ${po.status})`)
      return tx.purchaseOrder.update({ where: { id: po.id }, data: { status: 'CONFIRMED' } })
    })
    await audit(ctx, 'CONFIRM', 'PurchaseOrder', body.orderId)
    return ok(updated)
  }

  if (body.action === 'receive') {
    requirePermission(ctx, 'purchasing.receipt.post')
    if (!body.receiptLines?.length) throw new BusinessError('VALIDATION_ERROR', 'receiptLines required')
    const result = await prisma.$transaction(async (tx) => postGoodsReceipt(tx, ctx, { purchaseOrderId: body.orderId, lines: body.receiptLines! }))
    await audit(ctx, 'POST', 'GoodsReceipt', result.goodsReceipt.id, { po: body.orderId })
    return ok(result)
  }

  requirePermission(ctx, 'purchasing.invoice.post')
  const result = await prisma.$transaction(async (tx) => postSupplierInvoiceFromOrder(tx, ctx, { purchaseOrderId: body.orderId, documentNo: body.supplierDocumentNo }))
  await audit(ctx, 'POST', 'SupplierInvoice', result.id, { po: body.orderId })
  return ok(result)
})
