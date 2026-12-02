import { Prisma } from '@prisma/client'
import { D } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'
import type { TenantContext } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { postJournal } from './journal'

const PD = Prisma.Decimal

/** Trial balance as of date (includes POSTED + REVERSED so reversals net to 0; retains inactive accounts with history). */
export async function trialBalance(ctx: TenantContext, asOf: Date) {
  const [accounts, lines] = await Promise.all([
    prisma.account.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: { code: 'asc' },
    }),
    prisma.journalLine.findMany({
      where: {
        account: { tenantId: ctx.tenantId },
        entry: { tenantId: ctx.tenantId, status: { in: ['POSTED', 'REVERSED'] }, entryDate: { lte: asOf } },
      },
      select: { accountId: true, debit: true, credit: true },
    }),
  ])
  const byAccount = new Map<string, { debit: Prisma.Decimal; credit: Prisma.Decimal }>()
  for (const l of lines) {
    const cur = byAccount.get(l.accountId) ?? { debit: new PD(0), credit: new PD(0) }
    cur.debit = cur.debit.plus(l.debit)
    cur.credit = cur.credit.plus(l.credit)
    byAccount.set(l.accountId, cur)
  }
  let totalDebit = new PD(0), totalCredit = new PD(0)
  const rows = accounts
    .filter((a) => a.isActive || byAccount.has(a.id))
    .map((a) => {
      const agg = byAccount.get(a.id) ?? { debit: new PD(0), credit: new PD(0) }
      const balance = agg.debit.minus(agg.credit)
      totalDebit = totalDebit.plus(agg.debit)
      totalCredit = totalCredit.plus(agg.credit)
      return {
        code: a.code, name: a.name, type: a.type,
        debit: agg.debit.toFixed(2), credit: agg.credit.toFixed(2),
        balance: balance.toFixed(2),
        balanceNormal: a.type === 'ASSET' || a.type === 'EXPENSE' ? balance : balance.negated(),
      }
    })
  if (!totalDebit.eq(totalCredit)) {
    throw new BusinessError('INTERNAL', `Ledger corruption detected: trial balance debit ${totalDebit.toFixed(2)} ≠ credit ${totalCredit.toFixed(2)}`)
  }
  return { rows, totalDebit: totalDebit.toFixed(2), totalCredit: totalCredit.toFixed(2), asOf: asOf.toISOString() }
}

export async function profitAndLoss(ctx: TenantContext, from: Date, to: Date) {
  const lines = await prisma.journalLine.findMany({
    where: {
      account: { tenantId: ctx.tenantId },
      entry: { tenantId: ctx.tenantId, status: { in: ['POSTED', 'REVERSED'] }, entryDate: { gte: from, lte: to } },
    },
    include: { account: { select: { type: true, code: true, name: true } } },
  })
  let revenue = new PD(0), expense = new PD(0)
  const byAccount = new Map<string, { code: string; name: string; amount: Prisma.Decimal; type: string }>()
  for (const l of lines) {
    const key = l.accountId
    const cur = byAccount.get(key) ?? { code: l.account.code, name: l.account.name, amount: new PD(0), type: l.account.type }
    if (l.account.type === 'REVENUE') {
      revenue = revenue.plus(l.credit.minus(l.debit))
      cur.amount = cur.amount.plus(l.credit.minus(l.debit))
    } else if (l.account.type === 'EXPENSE') {
      expense = expense.plus(l.debit.minus(l.credit))
      cur.amount = cur.amount.plus(l.debit.minus(l.credit))
    } else continue
    byAccount.set(key, cur)
  }
  const revenueRows = [...byAccount.values()].filter((r) => r.type === 'REVENUE').map((r) => ({ code: r.code, name: r.name, amount: r.amount.toFixed(2) }))
  const expenseRows = [...byAccount.values()].filter((r) => r.type === 'EXPENSE').map((r) => ({ code: r.code, name: r.name, amount: r.amount.toFixed(2) }))
  const net = revenue.minus(expense)
  return {
    from: from.toISOString(), to: to.toISOString(),
    revenue: revenue.toFixed(2), expense: expense.toFixed(2), netProfit: net.toFixed(2),
    marginPercent: revenue.isZero() ? '0' : net.div(revenue).times(100).toFixed(2),
    revenueRows, expenseRows,
  }
}

export async function balanceSheet(ctx: TenantContext, asOf: Date) {
  const tb = await trialBalance(ctx, asOf)
  const rows = tb.rows.map((r) => ({
    code: r.code, name: r.name, type: r.type,
    balance: r.balanceNormal,
  }))
  const sumBy = (t: string) => rows.filter((r) => r.type === t).reduce((a, r) => a.plus(r.balance), new PD(0))
  const assets = sumBy('ASSET'), liabilities = sumBy('LIABILITY'), equity = sumBy('EQUITY')
  const currentEarnings = sumBy('REVENUE').minus(sumBy('EXPENSE'))
  const totalEquity = equity.plus(currentEarnings)
  return {
    asOf: asOf.toISOString(),
    rows,
    assets: assets.toFixed(2),
    liabilities: liabilities.toFixed(2),
    equity: equity.toFixed(2),
    currentEarnings: currentEarnings.toFixed(2),
    totalEquity: totalEquity.toFixed(2),
    checkEquity: assets.minus(liabilities).minus(totalEquity).toFixed(2),
  }
}

/** Tutup buku akhir tahun fiskal: nol-kan akun REVENUE & EXPENSE tahun tsb ke akun Laba Ditahan (EQUITY). */
export async function postClosingEntry(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  year: number,
  retainedEarningsAccountId: string,
) {
  const retained = await tx.account.findFirst({
    where: { id: retainedEarningsAccountId, tenantId: ctx.tenantId, type: 'EQUITY', isActive: true, isPostable: true },
  })
  if (!retained) throw new BusinessError('NOT_FOUND', 'Akun Laba Ditahan (EQUITY) tidak ditemukan atau tidak aktif')

  const from = new Date(year, 0, 1)
  const to = new Date(year, 11, 31, 23, 59, 59, 999)
  const existingClosing = await tx.journalEntry.findFirst({
    where: { tenantId: ctx.tenantId, sourceType: 'CLOSING_ENTRY', sourceId: String(year), status: 'POSTED' },
  })
  if (existingClosing) {
    throw new BusinessError('CONFLICT', `Closing journal untuk tahun ${year} sudah pernah diposting (${existingClosing.code})`)
  }

  const lines = await tx.journalLine.findMany({
    where: {
      account: { tenantId: ctx.tenantId, type: { in: ['REVENUE', 'EXPENSE'] } },
      entry: { tenantId: ctx.tenantId, status: { in: ['POSTED', 'REVERSED'] }, entryDate: { gte: from, lte: to } },
    },
    include: { account: { select: { id: true, code: true, type: true } } },
  })

  const netByAccount = new Map<string, { type: string; net: Prisma.Decimal }>()
  for (const l of lines) {
    const cur = netByAccount.get(l.accountId) ?? { type: l.account.type, net: new PD(0) }
    cur.net = cur.net.plus(l.debit).minus(l.credit)
    netByAccount.set(l.accountId, cur)
  }

  const closingLines: { accountId: string; debit?: Prisma.Decimal; credit?: Prisma.Decimal; memo?: string }[] = []
  let netIncome = new PD(0)

  for (const [accountId, info] of netByAccount) {
    const rounded = info.net.toDecimalPlaces(2)
    if (rounded.isZero()) continue
    if (rounded.greaterThan(0)) {
      closingLines.push({ accountId, credit: rounded, memo: `Closing ${year}` })
    } else {
      closingLines.push({ accountId, debit: rounded.abs(), memo: `Closing ${year}` })
    }
    netIncome = netIncome.minus(rounded)
  }

  if (closingLines.length === 0) {
    throw new BusinessError('BUSINESS_RULE', `Tidak ada saldo pendapatan/beban yang perlu ditutup untuk tahun ${year}`)
  }

  const netRounded = netIncome.toDecimalPlaces(2)
  if (netRounded.greaterThan(0)) {
    closingLines.push({ accountId: retained.id, credit: netRounded, memo: `Laba bersih ${year}` })
  } else if (netRounded.lessThan(0)) {
    closingLines.push({ accountId: retained.id, debit: netRounded.abs(), memo: `Rugi bersih ${year}` })
  }

  return postJournal(tx, ctx, {
    date: new Date(year, 11, 31),
    description: `Jurnal penutup tahun fiskal ${year}`,
    sourceType: 'CLOSING_ENTRY',
    sourceId: String(year),
    lines: closingLines,
  })
}

export async function arAging(ctx: TenantContext, asOf: Date) {
  const invoices = await prisma.salesInvoice.findMany({
    where: {
      tenantId: ctx.tenantId,
      status: { in: ['POSTED', 'PARTIALLY_PAID'] },
      invoiceDate: { lte: asOf },
    },
    include: { customer: { select: { code: true, name: true } } },
  })
  const buckets = [
    { key: 'current', label: '0-30 hari', min: 0, max: 30 },
    { key: 'd30', label: '31-60 hari', min: 31, max: 60 },
    { key: 'd60', label: '61-90 hari', min: 61, max: 90 },
    { key: 'd90', label: '>90 hari', min: 91, max: 999999 },
  ]
  const customers = new Map<string, { code: string; name: string; total: Prisma.Decimal; current: Prisma.Decimal; d30: Prisma.Decimal; d60: Prisma.Decimal; d90: Prisma.Decimal }>()
  let grandTotal = new PD(0)
  for (const inv of invoices) {
    const outstanding = D(inv.total).minus(D(inv.paidAmount)).minus(D(inv.returnedAmount ?? 0))
    if (outstanding.lte(0)) continue
    const days = Math.floor((asOf.getTime() - inv.dueDate.getTime()) / 86400_000)
    const key = inv.customerId
    const cur = customers.get(key) ?? { code: inv.customer.code, name: inv.customer.name, total: new PD(0), current: new PD(0), d30: new PD(0), d60: new PD(0), d90: new PD(0) }
    cur.total = cur.total.plus(outstanding)
    grandTotal = grandTotal.plus(outstanding)
    if (days <= 30) cur.current = cur.current.plus(outstanding)
    else if (days <= 60) cur.d30 = cur.d30.plus(outstanding)
    else if (days <= 90) cur.d60 = cur.d60.plus(outstanding)
    else cur.d90 = cur.d90.plus(outstanding)
    customers.set(key, cur)
  }
  return {
    asOf: asOf.toISOString(), grandTotal: grandTotal.toFixed(2), buckets,
    customers: [...customers.values()].map((c) => ({
      code: c.code, name: c.name, total: c.total.toFixed(2),
      current: c.current.toFixed(2), d30: c.d30.toFixed(2), d60: c.d60.toFixed(2), d90: c.d90.toFixed(2),
    })).sort((a, b) => Number(b.total) - Number(a.total)),
  }
}

export async function apAging(ctx: TenantContext, asOf: Date) {
  const invoices = await prisma.supplierInvoice.findMany({
    where: {
      tenantId: ctx.tenantId,
      status: { in: ['POSTED', 'PARTIALLY_PAID'] },
      invoiceDate: { lte: asOf },
    },
    include: { supplier: { select: { code: true, name: true } } },
  })
  const suppliers = new Map<string, { code: string; name: string; total: Prisma.Decimal }>()
  let grandTotal = new PD(0)
  for (const inv of invoices) {
    const outstanding = D(inv.total).minus(D(inv.paidAmount)).minus(D(inv.returnedAmount ?? 0))
    if (outstanding.lte(0)) continue
    const key = inv.supplierId
    const cur = suppliers.get(key) ?? { code: inv.supplier.code, name: inv.supplier.name, total: new PD(0) }
    cur.total = cur.total.plus(outstanding)
    grandTotal = grandTotal.plus(outstanding)
    suppliers.set(key, cur)
  }
  return {
    asOf: asOf.toISOString(), grandTotal: grandTotal.toFixed(2),
    suppliers: [...suppliers.values()].map((s) => ({ code: s.code, name: s.name, total: s.total.toFixed(2) })).sort((a, b) => Number(b.total) - Number(a.total)),
  }
}

export async function listJournals(ctx: TenantContext, p: { page: number; pageSize: number; from?: Date; to?: Date }) {
  const where = {
    tenantId: ctx.tenantId,
    ...(p.from || p.to ? { entryDate: { ...(p.from ? { gte: p.from } : {}), ...(p.to ? { lte: p.to } : {}) } } : {}),
  }
  const [total, items] = await Promise.all([
    prisma.journalEntry.count({ where }),
    prisma.journalEntry.findMany({
      where,
      orderBy: { entryDate: 'desc' },
      skip: (p.page - 1) * p.pageSize,
      take: p.pageSize,
      include: { lines: { include: { account: { select: { code: true, name: true } } } } },
    }),
  ])
  return { items, pagination: { page: p.page, pageSize: p.pageSize, total } }
}

export async function cashFlow(ctx: TenantContext, from: Date, to: Date) {
  const accounts = await prisma.account.findMany({ where: { tenantId: ctx.tenantId, type: 'ASSET', subtype: { in: ['CASH', 'BANK'] } } })
  const accountIds = accounts.map((a) => a.id)
  const lines = await prisma.journalLine.findMany({
    where: {
      accountId: { in: accountIds },
      entry: { tenantId: ctx.tenantId, status: { in: ['POSTED', 'REVERSED'] }, entryDate: { gte: from, lte: to } },
    },
    include: { entry: { select: { code: true, description: true, entryDate: true, sourceType: true } } },
    orderBy: { entry: { entryDate: 'asc' } },
  })
  let inflow = new PD(0), outflow = new PD(0)
  const movements = lines.map((l) => {
    const net = l.debit.minus(l.credit)
    if (net.greaterThan(0)) inflow = inflow.plus(net)
    else outflow = outflow.plus(net.abs())
    return {
      date: l.entry.entryDate.toISOString(), code: l.entry.code,
      description: l.entry.description, sourceType: l.entry.sourceType,
      debit: l.debit.toFixed(2), credit: l.credit.toFixed(2),
    }
  })
  return { from: from.toISOString(), to: to.toISOString(), inflow: inflow.toFixed(2), outflow: outflow.toFixed(2), net: inflow.minus(outflow).toFixed(2), movements }
}
