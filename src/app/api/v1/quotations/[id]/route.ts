import { NextRequest } from 'next/server'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { withTenant, ok, parseBody, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { requireEntitlement } from '@/server/auth/entitlement'
import { prisma } from '@/server/db'
import { nextDocNumber } from '@/server/services/numbering'
import { computeItemTotals } from '@/server/services/doc-math'
import { DOC_TYPE } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'

type Tx = Prisma.TransactionClient

export const GET = withTenant(async (_req, ctx, params) => {
  requirePermission(ctx, 'sales.order.create')
  const q = await prisma.quotation.findFirst({
    where: { id: params.id, tenantId: ctx.tenantId },
    include: { items: { include: { product: { select: { code: true, name: true, baseUnit: { select: { code: true } } } } } } },
  })
  if (!q) throw new BusinessError('NOT_FOUND', 'Quotation tidak ditemukan')

  const [customer, lead] = await Promise.all([
    q.customerId
      ? prisma.customer.findFirst({ where: { id: q.customerId, tenantId: ctx.tenantId }, select: { id: true, code: true, name: true } })
      : null,
    q.leadId
      ? prisma.lead.findFirst({ where: { id: q.leadId, tenantId: ctx.tenantId }, select: { id: true, name: true, company: true } })
      : null,
  ])
  return ok({ ...q, customer, lead })
})

/** Buat SO DRAFT dari quotation items di dalam transaksi; set status quotation CONVERTED. */
async function convertToSalesOrder(tx: Tx, tenantId: string, userId: string, quotationId: string, code: string): Promise<{ soId: string; soCode: string }> {
  const q = await tx.quotation.findFirst({ where: { id: quotationId, tenantId } })
  if (!q) throw new BusinessError('NOT_FOUND', 'Quotation tidak ditemukan')
  if (!q.customerId) {
    throw new BusinessError('BUSINESS_RULE', 'Convert memerlukan customer: pilih/ubah lead menjadi customer dulu')
  }
  const customer = await tx.customer.findFirst({ where: { id: q.customerId, tenantId } })
  if (!customer) throw new BusinessError('NOT_FOUND', 'Customer tidak ditemukan')

  const warehouse = await tx.warehouse.findFirst({ where: { tenantId, isActive: true }, orderBy: { code: 'asc' } })
  if (!warehouse) throw new BusinessError('NOT_FOUND', 'Gudang tidak ditemukan: buat minimal satu gudang terlebih dahulu')

  const items = await tx.quotationItem.findMany({ where: { quotationId: q.id }, orderBy: { id: 'asc' } })
  if (items.length === 0) throw new BusinessError('BUSINESS_RULE', 'Quotation tidak memiliki item')

  const soCode = await nextDocNumber(tx, tenantId, DOC_TYPE.SO)
  const so = await tx.salesOrder.create({
    data: {
      tenantId,
      code: soCode,
      customerId: q.customerId,
      warehouseId: warehouse.id,
      orderDate: new Date(),
      status: 'DRAFT',
      subtotal: q.subtotal,
      taxAmount: q.taxAmount,
      total: q.total,
      notes: `Konversi dari Quotation ${code}`,
      paymentType: 'CREDIT',
      createdBy: userId,
      items: {
        create: items.map((i) => ({
          productId: i.productId,
          qty: i.qty,
          price: i.price,
          discountPercent: i.discountPercent,
          taxRatePercent: i.taxRatePercent,
          subtotal: i.subtotal,
          taxAmount: computeItemTotals(i).taxAmount,
          total: i.total,
        })),
      },
    },
  })
  await tx.quotation.update({ where: { id: q.id }, data: { status: 'CONVERTED' } })
  return { soId: so.id, soCode: so.code }
}

const actionSchema = z.object({
  action: z.enum(['send', 'accept', 'reject', 'convert']),
  /** accept + converted=true: terima sekaligus konversi ke SO dalam satu aksi. */
  converted: z.boolean().optional(),
})

/** Action endpoint: send (DRAFT→SENT), accept (→ACCEPTED), reject (→REJECTED), convert (ACCEPTED→SO DRAFT + CONVERTED). */
export const POST = withTenant(async (req: NextRequest, ctx, params) => {
  const body = await parseBody(req, actionSchema)
  const q = await prisma.quotation.findFirst({ where: { id: params.id, tenantId: ctx.tenantId } })
  if (!q) throw new BusinessError('NOT_FOUND', 'Quotation tidak ditemukan')

  const canEdit = body.action !== 'convert'
  if (canEdit) requirePermission(ctx, 'sales.order.update')
  else requirePermission(ctx, 'sales.order.create')

  if (body.action === 'send') {
    if (q.status !== 'DRAFT') throw new BusinessError('BUSINESS_RULE', 'Hanya quotation berstatus DRAFT yang bisa dikirim')
    const updated = await prisma.quotation.update({ where: { id: q.id }, data: { status: 'SENT' } })
    await audit(ctx, 'SEND', 'Quotation', q.id, { code: q.code })
    return ok(updated)
  }

  if (body.action === 'reject') {
    if (!['DRAFT', 'SENT'].includes(q.status)) throw new BusinessError('BUSINESS_RULE', 'Hanya quotation DRAFT/SENT yang bisa ditolak')
    const updated = await prisma.quotation.update({ where: { id: q.id }, data: { status: 'REJECTED' } })
    await audit(ctx, 'REJECT', 'Quotation', q.id, { code: q.code })
    return ok(updated)
  }

  if (body.action === 'accept' && body.converted !== true) {
    if (!['DRAFT', 'SENT'].includes(q.status)) throw new BusinessError('BUSINESS_RULE', 'Hanya quotation DRAFT/SENT yang bisa diterima')
    const updated = await prisma.quotation.update({ where: { id: q.id }, data: { status: 'ACCEPTED' } })
    await audit(ctx, 'ACCEPT', 'Quotation', q.id, { code: q.code })
    return ok(updated)
  }

  // convert (dan accept + converted=true)
  requirePermission(ctx, 'sales.order.create')
  await requireEntitlement(ctx.tenantId, 'sales')
  const result = await prisma.$transaction(async (tx) => {
    if (body.action === 'accept') {
      if (!['DRAFT', 'SENT'].includes(q.status)) throw new BusinessError('BUSINESS_RULE', 'Hanya quotation DRAFT/SENT yang bisa diterima')
      await tx.quotation.update({ where: { id: q.id }, data: { status: 'ACCEPTED' } })
    } else if (q.status !== 'ACCEPTED') {
      throw new BusinessError('BUSINESS_RULE', 'Hanya quotation berstatus ACCEPTED yang bisa dikonversi ke Sales Order')
    }
    return convertToSalesOrder(tx, ctx.tenantId, ctx.userId, q.id, q.code)
  })
  const quotation = await prisma.quotation.findUnique({ where: { id: q.id } })
  await audit(ctx, 'CONVERT', 'Quotation', q.id, { code: q.code, salesOrder: result.soCode })
  return ok({ quotation, salesOrder: { id: result.soId, code: result.soCode, status: 'DRAFT' } })
})
