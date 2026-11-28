import { NextRequest } from 'next/server'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { withTenant, ok, parseQuery } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.string().optional(),
  supplierId: z.string().optional(),
  /** open=true hanya invoice POSTED/PARTIALLY_PAID (siap dibayar) */
  open: z.enum(['true', 'false']).optional(),
  search: z.string().optional(),
})

/** Daftar invoice supplier (untuk form pembayaran & daftar AP). */
export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'purchasing.view')
  const q = parseQuery(req, listQuery)
  const where: Prisma.SupplierInvoiceWhereInput = {
    tenantId: ctx.tenantId,
    ...(q.status ? { status: q.status } : q.open === 'true' ? { status: { in: ['POSTED', 'PARTIALLY_PAID'] } } : {}),
    ...(q.supplierId ? { supplierId: q.supplierId } : {}),
    ...(q.search ? { OR: [{ code: { contains: q.search } }, { supplier: { name: { contains: q.search } } }] } : {}),
  }
  const [total, items] = await Promise.all([
    prisma.supplierInvoice.count({ where }),
    prisma.supplierInvoice.findMany({
      where,
      orderBy: { invoiceDate: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: {
        supplier: { select: { code: true, name: true } },
        purchaseOrder: { select: { code: true } },
      },
    }),
  ])
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})
