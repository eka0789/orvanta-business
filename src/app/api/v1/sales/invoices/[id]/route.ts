import { withTenant, ok, fail } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'

/** Detail invoice lengkap dengan item (untuk form retur per-baris & tampilan). */
export const GET = withTenant(async (_req, ctx, params) => {
  requirePermission(ctx, 'sales.view')
  const invoice = await prisma.salesInvoice.findFirst({
    where: { id: params.id, tenantId: ctx.tenantId },
    include: {
      customer: { select: { id: true, code: true, name: true } },
      salesOrder: { select: { id: true, code: true, warehouseId: true } },
      items: {
        include: {
          product: { select: { code: true, name: true } },
          salesReturnItems: { select: { qty: true } },
        },
        orderBy: { id: 'asc' },
      },
      allocations: { include: { payment: { select: { code: true, paymentDate: true } } } },
      returns: { select: { id: true, code: true, total: true, status: true, returnDate: true, reason: true } },
    },
  })
  if (!invoice) return fail('NOT_FOUND', 'Sales invoice not found', 404)
  return ok(invoice)
})
