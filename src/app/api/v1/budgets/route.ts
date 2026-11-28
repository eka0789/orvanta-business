import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { D } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'

const listQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
})

/** Budget vs actual per akun beban: budget tahun (Σ bulanan + tahunan) vs Σ jurnal EXPENSE (debit−credit) dalam tahun. */
export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.view')
  const q = parseQuery(req, listQuery)
  const year = q.year ?? new Date().getFullYear()
  const start = new Date(year, 0, 1)
  const end = new Date(year + 1, 0, 1)

  const [budgets, actualLines] = await Promise.all([
    prisma.budget.findMany({
      where: { tenantId: ctx.tenantId, year },
      include: { account: { select: { id: true, code: true, name: true } } },
      orderBy: { id: 'asc' },
    }),
    prisma.journalLine.groupBy({
      by: ['accountId'],
      _sum: { debit: true, credit: true },
      where: {
        entry: { tenantId: ctx.tenantId, status: 'POSTED', entryDate: { gte: start, lt: end } },
        account: { type: 'EXPENSE' },
      },
    }),
  ])

  const budgetMap = new Map<string, { account: { id: string; code: string; name: string }; budget: ReturnType<typeof D> }>()
  for (const b of budgets) {
    const cur = budgetMap.get(b.accountId)
    budgetMap.set(b.accountId, {
      account: b.account,
      budget: (cur?.budget ?? D(0)).plus(b.amount),
    })
  }
  const actualMap = new Map<string, ReturnType<typeof D>>()
  for (const line of actualLines) {
    const actual = D(line._sum.debit ?? 0).minus(D(line._sum.credit ?? 0))
    actualMap.set(line.accountId, (actualMap.get(line.accountId) ?? D(0)).plus(actual))
  }

  const accountIds = [...new Set([...budgetMap.keys(), ...actualMap.keys()])]
  const accounts = accountIds.length > 0
    ? await prisma.account.findMany({
        where: { tenantId: ctx.tenantId, id: { in: accountIds } },
        select: { id: true, code: true, name: true },
        orderBy: { code: 'asc' },
      })
    : []

  const items = accounts.map((a) => {
    const budget = (budgetMap.get(a.id)?.budget ?? D(0)).toDecimalPlaces(2)
    const actual = (actualMap.get(a.id) ?? D(0)).toDecimalPlaces(2)
    return {
      accountId: a.id,
      accountCode: a.code,
      accountName: a.name,
      budget: budget.toFixed(2),
      actual: actual.toFixed(2),
      variance: budget.minus(actual).toDecimalPlaces(2).toFixed(2),
    }
  })
  return ok({ year, items })
})

const upsertSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12).nullable().optional(),
  accountId: z.string(),
  amount: z.number().positive(),
})

/** Set budget per akun (month null = tahunan) — upsert pada @unique tenant+year+account+month. */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.journal.create')
  const body = await parseBody(req, upsertSchema)
  const month = body.month ?? null

  const account = await prisma.account.findFirst({
    where: { id: body.accountId, tenantId: ctx.tenantId, type: 'EXPENSE', isActive: true, isPostable: true },
  })
  if (!account) throw new BusinessError('BUSINESS_RULE', 'Akun budget tidak valid (harus akun EXPENSE aktif & postable)')

  const budget = await prisma.$transaction(async (tx) => {
    const existing = await tx.budget.findFirst({
      where: { tenantId: ctx.tenantId, year: body.year, accountId: body.accountId, month },
    })
    if (existing) {
      return tx.budget.update({ where: { id: existing.id }, data: { amount: D(body.amount).toDecimalPlaces(2) } })
    }
    return tx.budget.create({
      data: {
        tenantId: ctx.tenantId, year: body.year, month, accountId: body.accountId,
        amount: D(body.amount).toDecimalPlaces(2),
      },
    })
  })

  await audit(ctx, 'UPSERT', 'Budget', budget.id, { year: body.year, month, accountId: body.accountId, amount: body.amount })
  return ok(budget, 201)
})

/** Hapus budget. */
export const DELETE = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.journal.create')
  const id = new URL(req.url).searchParams.get('id')
  if (!id) throw new BusinessError('VALIDATION_ERROR', 'Query id wajib diisi')
  const budget = await prisma.budget.findFirst({ where: { id, tenantId: ctx.tenantId } })
  if (!budget) throw new BusinessError('NOT_FOUND', 'Budget not found')
  await prisma.budget.delete({ where: { id: budget.id } })
  await audit(ctx, 'DELETE', 'Budget', budget.id, { year: budget.year, month: budget.month })
  return ok({ deleted: true })
})
