import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { Prisma } from '@prisma/client'
import { closeReconciliation } from '@/server/services/bank-recon-service'

export const GET = withTenant(async (_req, ctx) => {
  requirePermission(ctx, 'finance.view')
  const recons = await prisma.bankReconciliation.findMany({
    where: { tenantId: ctx.tenantId },
    orderBy: { createdAt: 'desc' },
    take: 30,
    include: {
      paymentAccount: { select: { code: true, name: true, type: true } },
      lines: { orderBy: { date: 'asc' } },
    },
  })
  // kandidat GL lines (kas/bank) untuk pemadanan — per recon
  const glByRecon: Record<string, unknown[]> = {}
  for (const r of recons) {
    const account = await prisma.paymentAccount.findFirst({ where: { id: r.paymentAccountId }, select: { accountId: true } })
    if (!account) continue
    const glLines = await prisma.journalLine.findMany({
      where: { accountId: account.accountId, entry: { tenantId: ctx.tenantId, status: 'POSTED' } },
      orderBy: { entry: { entryDate: 'desc' } },
      take: 200,
      select: {
        id: true, debit: true, credit: true,
        entry: { select: { code: true, description: true, entryDate: true } },
      },
    })
    glByRecon[r.id] = glLines.map((l) => ({
      id: l.id,
      date: l.entry.entryDate,
      code: l.entry.code,
      description: l.entry.description,
      net: new Prisma.Decimal(l.debit).minus(new Prisma.Decimal(l.credit)).toFixed(2),
    }))
  }
  return ok({ items: recons, glCandidates: glByRecon })
})

const createSchema = z.object({
  paymentAccountId: z.string(),
  statementDate: z.string(),
  closingBalance: z.number(),
  lines: z.array(z.object({
    date: z.string(),
    description: z.string().min(1).max(200),
    amount: z.number(), // signed per koran
  })).min(1).max(300),
})

/** Buat sesi rekonsiliasi dari rekening koran (tempel/manual). */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.view')
  const body = await parseBody(req, createSchema)
  const paymentAccount = await prisma.paymentAccount.findFirst({ where: { id: body.paymentAccountId, tenantId: ctx.tenantId } })
  if (!paymentAccount) return ok({ error: 'PAYMENT_ACCOUNT_NOT_FOUND' }, 404)
  const recon = await prisma.bankReconciliation.create({
    data: {
      tenantId: ctx.tenantId, paymentAccountId: body.paymentAccountId,
      statementDate: new Date(body.statementDate), closingBalance: body.closingBalance,
      createdBy: ctx.userId,
      lines: { create: body.lines.map((l) => ({ date: new Date(l.date), description: l.description, amount: l.amount })) },
    },
    include: { lines: true },
  })
  await audit(ctx, 'CREATE', 'BankReconciliation', recon.id, { lines: body.lines.length })
  return ok(recon, 201)
})

const matchSchema = z.object({
  reconId: z.string(),
  lineId: z.string(),
  journalLineId: z.string(), // baris jurnal kas/bank yang dipadankan
})

/** Padankan satu baris koran dengan satu baris jurnal GL. */
export const PUT = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.view')
  const body = await parseBody(req, matchSchema)
  const recon = await prisma.bankReconciliation.findFirst({ where: { id: body.reconId, tenantId: ctx.tenantId } })
  if (!recon) return ok({ error: 'NOT_FOUND' }, 404)
  if (recon.status !== 'DRAFT') return ok({ error: 'ALREADY_CLOSED' }, 422)
  const line = await prisma.bankReconLine.findFirst({ where: { id: body.lineId, reconId: recon.id } })
  if (!line) return ok({ error: 'LINE_NOT_FOUND' }, 404)
  const journalLine = await prisma.journalLine.findFirst({
    where: { id: body.journalLineId, entry: { tenantId: ctx.tenantId, status: 'POSTED' } },
  })
  if (!journalLine) return ok({ error: 'JOURNAL_LINE_NOT_FOUND' }, 404)
  const net = new Prisma.Decimal(journalLine.debit).minus(new Prisma.Decimal(journalLine.credit))
  if (!net.eq(new Prisma.Decimal(line.amount))) {
    return ok({ error: 'AMOUNT_MISMATCH', glNet: net.toFixed(2), statement: new Prisma.Decimal(line.amount).toFixed(2) }, 422)
  }
  const updated = await prisma.bankReconLine.update({ where: { id: line.id }, data: { matched: true, matchedJournalLineId: journalLine.id } })
  return ok(updated)
})

const closeSchema = z.object({ reconId: z.string() })

/** Tutup rekonsiliasi — validasi saldo GL vs saldo koran. */
export const PATCH = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.journal.post')
  const body = await parseBody(req, closeSchema)
  const result = await prisma.$transaction(async (tx) => closeReconciliation(tx, ctx, body.reconId))
  await audit(ctx, 'RECONCILE', 'BankReconciliation', result.id)
  return ok(result)
})
