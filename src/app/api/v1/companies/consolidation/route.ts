import { z } from 'zod'
import { withTenant, ok, parseBody } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { Prisma } from '@prisma/client'

/** Konsolidasi multi-company (FR-002 Enterprise): agregat jurnal terposting (+ reversed) per perusahaan. */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.view')
  const body = await parseBody(req, z.object({ from: z.string(), to: z.string() }))
  const from = new Date(body.from)
  const to = new Date(body.to)
  const companies = await prisma.company.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { id: 'asc' } })
  const out = []
  let totalRevenue = new Prisma.Decimal(0)
  let totalExpense = new Prisma.Decimal(0)
  for (let idx = 0; idx < companies.length; idx++) {
    const c = companies[idx]
    const companyFilter = idx === 0
      ? { OR: [{ companyId: c.id }, { companyId: null }] }
      : { companyId: c.id }
    const lines = await prisma.journalLine.findMany({
      where: {
        entry: {
          tenantId: ctx.tenantId,
          status: { in: ['POSTED', 'REVERSED'] },
          entryDate: { gte: from, lte: to },
          ...companyFilter,
        },
      },
      include: { account: { select: { type: true } } },
    })
    let revenue = new Prisma.Decimal(0)
    let expense = new Prisma.Decimal(0)
    for (const l of lines) {
      if (l.account.type === 'REVENUE') revenue = revenue.plus(l.credit.minus(l.debit))
      else if (l.account.type === 'EXPENSE') expense = expense.plus(l.debit.minus(l.credit))
    }
    totalRevenue = totalRevenue.plus(revenue)
    totalExpense = totalExpense.plus(expense)
    out.push({ companyId: c.id, name: c.legalName, revenue: revenue.toFixed(2), expense: expense.toFixed(2), net: revenue.minus(expense).toFixed(2) })
  }
  return ok({
    from: from.toISOString(), to: to.toISOString(),
    companies: out,
    consolidated: { revenue: totalRevenue.toFixed(2), expense: totalExpense.toFixed(2), net: totalRevenue.minus(totalExpense).toFixed(2) },
  })
})
