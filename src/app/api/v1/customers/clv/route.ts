import { withTenant, ok } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'

/**
 * GET Customer Lifetime Value — agregasi invoice terposting per pelanggan.
 * Per customer: Σ total (CLV), Σ paidAmount (realized), jumlah invoice,
 * tanggal invoice pertama & terakhir. Diurutkan desc, dibatasi top 50.
 */
export const GET = withTenant(async (_req, ctx) => {
  requirePermission(ctx, 'sales.view')

  const grouped = await prisma.salesInvoice.groupBy({
    by: ['customerId'],
    where: { tenantId: ctx.tenantId, status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] } },
    _sum: { total: true, paidAmount: true },
    _count: { id: true },
    _min: { invoiceDate: true },
    _max: { invoiceDate: true },
  })

  const sorted = [...grouped]
    .sort((a, b) => Number(b._sum.total ?? 0) - Number(a._sum.total ?? 0))
    .slice(0, 50)

  const customerIds = sorted.map((g) => g.customerId)
  const customers = customerIds.length > 0
    ? await prisma.customer.findMany({ where: { tenantId: ctx.tenantId, id: { in: customerIds } }, select: { id: true, code: true, name: true } })
    : []
  const cmap = new Map(customers.map((c) => [c.id, c]))

  const items = sorted.map((g) => {
    const customer = cmap.get(g.customerId)
    return {
      customerId: g.customerId,
      code: customer?.code ?? '',
      name: customer?.name ?? '(pelanggan terhapus)',
      invoiceCount: g._count.id,
      total: (g._sum.total ?? 0).toFixed(2),
      realized: (g._sum.paidAmount ?? 0).toFixed(2),
      firstInvoiceDate: g._min.invoiceDate?.toISOString() ?? null,
      lastInvoiceDate: g._max.invoiceDate?.toISOString() ?? null,
    }
  })

  return ok({ items })
})
