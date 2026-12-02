import { z } from 'zod'
import { withTenant, ok, parseBody, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { postClosingEntry } from '@/server/services/finance-service'
import { BusinessError } from '@/server/errors'

/** Daftar periode fiskal (desc) + jumlah jurnal per periode. */
export const GET = withTenant(async (_req, ctx) => {
  requirePermission(ctx, 'finance.view')
  const items = await prisma.fiscalPeriod.findMany({
    where: { tenantId: ctx.tenantId },
    orderBy: [{ year: 'desc' }, { month: 'desc' }],
    include: { _count: { select: { journalEntries: true } } },
  })
  return ok({
    items: items.map((p) => ({
      id: p.id, year: p.year, month: p.month, status: p.status,
      closedAt: p.closedAt, closedBy: p.closedBy,
      journalCount: p._count.journalEntries,
    })),
  })
})

const putSchema = z.discriminatedUnion('action', [
  z.object({
    year: z.number().int().min(2000).max(2100),
    month: z.number().int().min(1).max(12),
    action: z.literal('close'),
  }),
  z.object({
    year: z.number().int().min(2000).max(2100),
    month: z.number().int().min(1).max(12),
    action: z.literal('reopen'),
  }),
  z.object({
    year: z.number().int().min(2000).max(2100),
    action: z.literal('close_year'),
    retainedEarningsAccountId: z.string().min(1),
  }),
])

/** Tutup periode, buka kembali, atau posting closing journal akhir tahun fiskal. */
export const PUT = withTenant(async (req, ctx) => {
  const body = await parseBody(req, putSchema)

  if (body.action === 'close_year') {
    requirePermission(ctx, 'finance.journal.post')
    const entry = await prisma.$transaction((tx) => postClosingEntry(tx, ctx, body.year, body.retainedEarningsAccountId))
    await audit(ctx, 'CLOSING_ENTRY', 'JournalEntry', entry.id, { year: body.year, code: entry.code })
    return ok({ closingEntry: entry }, 201)
  }

  const period = await prisma.fiscalPeriod.findFirst({
    where: { tenantId: ctx.tenantId, year: body.year, month: body.month },
  })
  if (!period) throw new BusinessError('NOT_FOUND', `Periode ${body.year}-${String(body.month).padStart(2, '0')} tidak ditemukan`)

  if (body.action === 'close') {
    requirePermission(ctx, 'finance.journal.post')
    if (period.status === 'CLOSED') throw new BusinessError('BUSINESS_RULE', 'Periode sudah CLOSED')
    const unposted = await prisma.journalEntry.count({
      where: { tenantId: ctx.tenantId, periodId: period.id, status: { notIn: ['POSTED', 'REVERSED'] } },
    })
    if (unposted > 0) {
      throw new BusinessError('BUSINESS_RULE', `Periode masih punya ${unposted} jurnal DRAFT — posting dulu sebelum close`)
    }
    const updated = await prisma.fiscalPeriod.update({
      where: { id: period.id },
      data: { status: 'CLOSED', closedAt: new Date(), closedBy: ctx.userId },
    })
    await audit(ctx, 'CLOSE', 'FiscalPeriod', period.id, { year: body.year, month: body.month })
    return ok({ period: updated })
  }

  requirePermission(ctx, 'finance.journal.reverse')
  if (period.status === 'OPEN') throw new BusinessError('BUSINESS_RULE', 'Periode sudah OPEN')
  const updated = await prisma.fiscalPeriod.update({
    where: { id: period.id },
    data: { status: 'OPEN', closedAt: null, closedBy: null },
  })
  await audit(ctx, 'REOPEN', 'FiscalPeriod', period.id, { year: body.year, month: body.month })
  return ok({ period: updated })
})
