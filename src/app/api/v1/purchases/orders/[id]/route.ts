import { withTenant, ok, fail } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'

/** PO detail-by-id (incl. items untuk form penerimaan parsial). */
export const GET = withTenant(async (_req, ctx, params) => {
  requirePermission(ctx, 'purchasing.view')
  const po = await prisma.purchaseOrder.findFirst({
    where: { id: params.id, tenantId: ctx.tenantId },
    include: {
      supplier: { select: { id: true, code: true, name: true, paymentTermDays: true } },
      warehouse: { select: { code: true, name: true } },
      items: {
        include: {
          product: { select: { code: true, name: true } },
        },
        orderBy: { id: 'asc' },
      },
      goodsReceipts: {
        orderBy: { receivedDate: 'desc' },
        include: { items: { include: { product: { select: { code: true, name: true } } } } },
      },
      supplierInvoices: {
        orderBy: { invoiceDate: 'desc' },
        select: { id: true, code: true, status: true, total: true, paidAmount: true, invoiceDate: true, dueDate: true },
      },
    },
  })
  if (!po) return fail('NOT_FOUND', 'Purchase order not found', 404)
  return ok(po)
})
