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
  customerId: z.string().optional(),
  search: z.string().optional(),
})

export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'sales.view')
  const q = parseQuery(req, listQuery)
  const where: Prisma.SalesInvoiceWhereInput = {
    tenantId: ctx.tenantId,
    ...(q.status ? { status: q.status } : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.search ? { OR: [{ code: { contains: q.search } }, { customer: { name: { contains: q.search } } }] } : {}),
  }
  const [total, items] = await Promise.all([
    prisma.salesInvoice.count({ where }),
    prisma.salesInvoice.findMany({
      where,
      orderBy: { invoiceDate: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: { customer: { select: { code: true, name: true } }, salesOrder: { select: { code: true } } },
    }),
  ])
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})
