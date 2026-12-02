import { z } from 'zod'
import { withTenant, ok, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { requireEntitlement } from '@/server/auth/entitlement'
import { prisma } from '@/server/db'
import { nextDocNumber } from '@/server/services/numbering'
import { computeItemTotals, sumTotals } from '@/server/services/doc-math'
import { D, DOC_TYPE } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'

const QUOTATION_STATUSES = ['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CONVERTED'] as const

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.string().optional(),
})

/** GET list — include jumlah item + nama customer/lead (tanpa relation di schema, di-resolve manual). */
export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'sales.view')
  const q = parseQuery(req, listQuery)
  const where = {
    tenantId: ctx.tenantId,
    ...(q.status && (QUOTATION_STATUSES as readonly string[]).includes(q.status) ? { status: q.status } : {}),
  }
  const [total, quotations] = await Promise.all([
    prisma.quotation.count({ where }),
    prisma.quotation.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: { _count: { select: { items: true } } },
    }),
  ])

  const customerIds = [...new Set(quotations.map((r) => r.customerId).filter((v): v is string => !!v))]
  const leadIds = [...new Set(quotations.map((r) => r.leadId).filter((v): v is string => !!v))]
  const [customers, leads] = await Promise.all([
    customerIds.length > 0
      ? prisma.customer.findMany({ where: { tenantId: ctx.tenantId, id: { in: customerIds } }, select: { id: true, code: true, name: true } })
      : [],
    leadIds.length > 0
      ? prisma.lead.findMany({ where: { tenantId: ctx.tenantId, id: { in: leadIds } }, select: { id: true, name: true, company: true } })
      : [],
  ])
  const cmap = new Map(customers.map((c) => [c.id, c]))
  const lmap = new Map(leads.map((l) => [l.id, l]))

  const items = quotations.map((r) => ({
    ...r,
    customer: r.customerId ? cmap.get(r.customerId) ?? null : null,
    lead: r.leadId ? lmap.get(r.leadId) ?? null : null,
  }))
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})

const createSchema = z.object({
  customerId: z.string().optional(),
  leadId: z.string().optional(),
  quotationDate: z.string().optional(),
  validUntil: z.string(),
  notes: z.string().max(2000).optional().nullable(),
  items: z.array(z.object({
    productId: z.string(),
    qty: z.number().positive(),
    price: z.number().nonnegative(),
    discountPercent: z.number().min(0).max(100).default(0),
    taxRatePercent: z.number().min(0).max(100).default(11),
  })).min(1).max(200),
})

/** POST create quotation — code QTN-YYYY-xxxx, status awal DRAFT. */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'sales.order.create')
  await requireEntitlement(ctx.tenantId, 'sales')
  const body = await parseBody(req, createSchema)

  if (!!body.customerId === !!body.leadId) {
    throw new BusinessError('VALIDATION_ERROR', 'Pilih Customer ATAU Lead (satu saja) untuk quotation.')
  }
  const validUntil = new Date(body.validUntil)
  if (Number.isNaN(validUntil.getTime())) {
    throw new BusinessError('VALIDATION_ERROR', 'validUntil tidak valid (format tanggal YYYY-MM-DD).')
  }

  const quotation = await prisma.$transaction(async (tx) => {
    const uniqueProductIds = [...new Set(body.items.map((i) => i.productId))]
    const validProducts = await tx.product.findMany({
      where: { id: { in: uniqueProductIds }, tenantId: ctx.tenantId },
      select: { id: true },
    })
    if (validProducts.length !== uniqueProductIds.length) {
      throw new BusinessError('NOT_FOUND', 'One or more products not found in this tenant')
    }
    if (body.customerId) {
      const customer = await tx.customer.findFirst({ where: { id: body.customerId, tenantId: ctx.tenantId } })
      if (!customer) throw new BusinessError('NOT_FOUND', 'Customer tidak ditemukan')
    } else if (body.leadId) {
      const lead = await tx.lead.findFirst({ where: { id: body.leadId, tenantId: ctx.tenantId } })
      if (!lead) throw new BusinessError('NOT_FOUND', 'Lead tidak ditemukan')
    }

    const lines = body.items.map((i) => ({ ...i, ...computeItemTotals(i) }))
    const totals = sumTotals(lines)
    const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.QTN)

    return tx.quotation.create({
      data: {
        tenantId: ctx.tenantId,
        code,
        customerId: body.customerId ?? null,
        leadId: body.leadId ?? null,
        quotationDate: body.quotationDate ? new Date(body.quotationDate) : new Date(),
        validUntil,
        notes: body.notes?.trim() || null,
        subtotal: totals.subtotal,
        taxAmount: totals.taxAmount,
        total: totals.total,
        status: 'DRAFT',
        createdBy: ctx.userId,
        items: {
          create: lines.map((i) => ({
            productId: i.productId,
            qty: D(i.qty),
            price: D(i.price),
            discountPercent: D(i.discountPercent),
            taxRatePercent: D(i.taxRatePercent),
            subtotal: i.subtotal,
            total: i.total,
          })),
        },
      },
      include: { items: true },
    })
  })

  await audit(ctx, 'CREATE', 'Quotation', quotation.id, { code: quotation.code })
  return ok(quotation, 201)
})
