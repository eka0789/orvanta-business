import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { confirmSalesOrder, postDelivery, postInvoiceFromOrder } from '@/server/services/sales-service'
import { BusinessError } from '@/server/errors'

export const GET = withTenant(async (_req, ctx, params) => {
  requirePermission(ctx, 'sales.view')
  const so = await prisma.salesOrder.findFirst({
    where: { id: params.id, tenantId: ctx.tenantId },
    include: {
      customer: { select: { code: true, name: true, paymentTermDays: true } },
      warehouse: { select: { code: true, name: true } },
      items: { include: { product: { select: { code: true, name: true } } } },
      deliveries: { include: { items: { include: { product: { select: { code: true, name: true } } } } } },
      invoices: { select: { id: true, code: true, status: true, total: true, paidAmount: true, invoiceDate: true, dueDate: true } },
    },
  })
  if (!so) return ok({ error: 'NOT_FOUND' }, 404)
  return ok(so)
})

const actionSchema = z.object({
  action: z.enum(['confirm', 'deliver', 'invoice', 'cancel']),
  deliveryLines: z.array(z.object({ salesOrderItemId: z.string(), qty: z.number().positive() })).optional(),
  driver: z.string().optional(),
})

/** Action endpoint: confirm (reserve), deliver (DO+COGS), invoice (AR), cancel (release reservations). */
export const POST = withTenant(async (req, ctx, params) => {
  const body = await parseBody(req, actionSchema)
  const so = await prisma.salesOrder.findFirst({ where: { id: params.id, tenantId: ctx.tenantId } })
  if (!so) return ok({ error: 'NOT_FOUND' }, 404)

  if (body.action === 'confirm') {
    requirePermission(ctx, 'sales.order.update')
    const result = await prisma.$transaction(async (tx) => confirmSalesOrder(tx, ctx, so.id))
    await audit(ctx, 'CONFIRM', 'SalesOrder', so.id, { code: so.code })
    return ok(result)
  }

  if (body.action === 'deliver') {
    requirePermission(ctx, 'sales.delivery.post')
    if (!body.deliveryLines?.length) throw new BusinessError('VALIDATION_ERROR', 'deliveryLines required')
    const result = await prisma.$transaction(async (tx) => postDelivery(tx, ctx, { salesOrderId: so.id, lines: body.deliveryLines!, driver: body.driver }))
    await audit(ctx, 'POST', 'DeliveryOrder', result.deliveryOrder.id, { code: result.deliveryOrder.code, so: so.code })
    return ok(result)
  }

  if (body.action === 'invoice') {
    requirePermission(ctx, 'sales.invoice.post')
    const result = await prisma.$transaction(async (tx) => postInvoiceFromOrder(tx, ctx, { salesOrderId: so.id }))
    await audit(ctx, 'POST', 'SalesInvoice', result.id, { code: result.code, so: so.code })
    return ok(result)
  }

  // cancel
  requirePermission(ctx, 'sales.order.update')
  if (['COMPLETED'].includes(so.status)) throw new BusinessError('BUSINESS_RULE', 'Completed orders cannot be cancelled')
  const cancelled = await prisma.$transaction(async (tx) => {
    const reservations = await tx.stockReservation.findMany({ where: { tenantId: ctx.tenantId, refId: so.id, status: 'ACTIVE' } })
    for (const res of reservations) {
      await tx.stockReservation.update({ where: { id: res.id }, data: { status: 'RELEASED', releasedAt: new Date() } })
      await tx.stockBalance.update({
        where: { tenantId_warehouseId_productId: { tenantId: ctx.tenantId, warehouseId: res.warehouseId, productId: res.productId } },
        data: { qtyReserved: { decrement: res.qty } },
      })
    }
    return tx.salesOrder.update({ where: { id: so.id }, data: { status: 'CANCELLED' } })
  })
  await audit(ctx, 'CANCEL', 'SalesOrder', so.id, { code: so.code })
  return ok(cancelled)
})
