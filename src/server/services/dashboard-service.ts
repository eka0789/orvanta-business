import { Prisma } from '@prisma/client'

import type { TenantContext } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { profitAndLoss, trialBalance } from './finance-service'

const PD = Prisma.Decimal

export interface DashboardRange { from: Date; to: Date; prevFrom: Date; prevTo: Date }

export function resolveRange(preset: string, customFrom?: string, customTo?: string): DashboardRange {
  const now = new Date()
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400_000)
  let from: Date, to: Date
  switch (preset) {
    case 'today': from = startOfDay(now); to = now; break
    case 'yesterday': from = startOfDay(addDays(now, -1)); to = addDays(startOfDay(now), -1); break
    case 'this_week': from = startOfDay(addDays(now, -6)); to = now; break
    case 'this_month': from = new Date(now.getFullYear(), now.getMonth(), 1); to = now; break
    case 'last_month': {
      const lmStart = new Date(now.getFullYear(), now.getMonth() - 1, 1)
      from = lmStart; to = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59); break
    }
    case 'this_quarter': {
      const q = Math.floor(now.getMonth() / 3)
      from = new Date(now.getFullYear(), q * 3, 1); to = now; break
    }
    case 'this_year': from = new Date(now.getFullYear(), 0, 1); to = now; break
    case 'custom':
      from = customFrom ? new Date(customFrom) : new Date(now.getFullYear(), now.getMonth(), 1)
      to = customTo ? new Date(customTo) : now
      break
    default: from = new Date(now.getFullYear(), now.getMonth(), 1); to = now
  }
  const span = to.getTime() - from.getTime()
  return { from, to, prevFrom: new Date(from.getTime() - span - 86400_000), prevTo: new Date(from.getTime() - 86400_000) }
}

function pctChange(current: Prisma.Decimal, previous: Prisma.Decimal): string {
  if (previous.isZero()) return current.isZero() ? '0' : '100'
  return current.minus(previous).div(previous).times(100).toDecimalPlaces(1).toFixed(1)
}

export async function dashboardSummary(ctx: TenantContext, range: DashboardRange, branchId?: string, warehouseId?: string) {
  const tenantWhere = { tenantId: ctx.tenantId, ...(branchId ? { salesOrder: { warehouse: { branchId } } } : {}) }

  const [pl, plPrev, cashAccounts, arOutstanding, apOutstanding, invValue, lowStock, pendingApprovals, monthly, topProducts, slowProducts, branchPerf, salesCount, salesCountPrev] = await Promise.all([
    profitAndLoss(ctx, range.from, range.to),
    profitAndLoss(ctx, range.prevFrom, range.prevTo),
    prisma.account.findMany({ where: { tenantId: ctx.tenantId, type: 'ASSET', subtype: { in: ['CASH', 'BANK'] } } }),
    prisma.salesInvoice.aggregate({
      _sum: { total: true, paidAmount: true, returnedAmount: true },
      where: { tenantId: ctx.tenantId, status: { in: ['POSTED', 'PARTIALLY_PAID'] } },
    }),
    prisma.supplierInvoice.aggregate({
      _sum: { total: true, paidAmount: true, returnedAmount: true },
      where: { tenantId: ctx.tenantId, status: { in: ['POSTED', 'PARTIALLY_PAID'] } },
    }),
    prisma.stockBalance.findMany({
      where: { tenantId: ctx.tenantId, ...(warehouseId ? { warehouseId } : {}) },
      select: { qtyOnHand: true, avgCost: true },
    }),
    prisma.product.count({ where: { tenantId: ctx.tenantId, status: 'ACTIVE' } }).then(async () => {
      // products below min stock (aggregate on balances joined to product)
      const balances = await prisma.stockBalance.findMany({
        where: { tenantId: ctx.tenantId, ...(warehouseId ? { warehouseId } : {}) },
        select: { productId: true, qtyOnHand: true, product: { select: { code: true, name: true, minStock: true } } },
      })
      return balances
        .filter((b) => new PD(b.qtyOnHand).lessThan(new PD(b.product.minStock)) && new PD(b.product.minStock).greaterThan(0))
        .map((b) => ({ code: b.product.code, name: b.product.name, onHand: new PD(b.qtyOnHand).toFixed(0), minStock: new PD(b.product.minStock).toFixed(0) }))
    }),
    prisma.approvalRequest.count({ where: { tenantId: ctx.tenantId, status: 'PENDING' } }),
    monthlyRevenue(ctx),
    topSellingProducts(ctx, range.from, range.to, 5),
    slowMovingProducts(ctx, 5),
    branchPerformance(ctx, range.from, range.to),
    prisma.salesOrder.count({ where: { ...tenantWhere, orderDate: { gte: range.from, lte: range.to }, status: { not: 'CANCELLED' } } }),
    prisma.salesOrder.count({ where: { tenantId: ctx.tenantId, orderDate: { gte: range.prevFrom, lte: range.prevTo }, status: { not: 'CANCELLED' } } }),
  ])

  const cashBalance = await cashBalances(ctx, cashAccounts)
  const arTotal = new PD(arOutstanding._sum.total ?? 0).minus(new PD(arOutstanding._sum.paidAmount ?? 0)).minus(new PD(arOutstanding._sum.returnedAmount ?? 0))
  const apTotal = new PD(apOutstanding._sum.total ?? 0).minus(new PD(apOutstanding._sum.paidAmount ?? 0)).minus(new PD(apOutstanding._sum.returnedAmount ?? 0))
  const inventoryValuation = invValue.reduce((a, b) => a.plus(new PD(b.qtyOnHand).times(new PD(b.avgCost))), new PD(0))

  return {
    period: { from: range.from.toISOString(), to: range.to.toISOString() },
    revenue: pl.revenue, revenuePrev: plPrev.revenue, revenueChangePercent: pctChange(new PD(pl.revenue), new PD(plPrev.revenue)),
    netProfit: pl.netProfit, netProfitPrev: plPrev.netProfit, netProfitChangePercent: pctChange(new PD(pl.netProfit), new PD(plPrev.netProfit)),
    grossMarginPercent: pl.marginPercent,
    operatingExpense: pl.expense,
    cashBalance: cashBalance.toFixed(2),
    cashAccounts: await cashAccountsDetail(ctx),
    outstandingReceivables: arTotal.toFixed(2),
    outstandingPayables: apTotal.toFixed(2),
    inventoryValuation: inventoryValuation.toFixed(2),
    lowStock: lowStock.slice(0, 8),
    lowStockCount: lowStock.length,
    pendingApprovals,
    salesCount, salesCountPrev, salesCountChangePercent: pctChange(new PD(salesCount), new PD(salesCountPrev)),
    monthlyRevenue: monthly,
    topProducts, slowProducts, branchPerformance: branchPerf,
  }
}

async function cashBalances(ctx: TenantContext, accounts: { id: string }[]) {
  if (accounts.length === 0) return new PD(0)
  const lines = await prisma.journalLine.findMany({
    where: { accountId: { in: accounts.map((a) => a.id) }, entry: { tenantId: ctx.tenantId, status: 'POSTED' } },
    select: { debit: true, credit: true },
  })
  return lines.reduce((a, l) => a.plus(new PD(l.debit)).minus(new PD(l.credit)), new PD(0))
}

async function cashAccountsDetail(ctx: TenantContext) {
  const accounts = await prisma.account.findMany({ where: { tenantId: ctx.tenantId, type: 'ASSET', subtype: { in: ['CASH', 'BANK'] } } })
  const out = []
  for (const a of accounts) {
    const lines = await prisma.journalLine.findMany({ where: { accountId: a.id, entry: { tenantId: ctx.tenantId, status: 'POSTED' } }, select: { debit: true, credit: true } })
    const bal = lines.reduce((x, l) => x.plus(new PD(l.debit)).minus(new PD(l.credit)), new PD(0))
    out.push({ code: a.code, name: a.name, subtype: a.subtype, balance: bal.toFixed(2) })
  }
  return out
}

async function monthlyRevenue(ctx: TenantContext) {
  const yearStart = new Date(new Date().getFullYear(), 0, 1)
  const invoices = await prisma.salesInvoice.findMany({
    where: { tenantId: ctx.tenantId, status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] }, invoiceDate: { gte: yearStart } },
    select: { invoiceDate: true, total: true },
  })
  const months: { month: string; revenue: number }[] = []
  const now = new Date()
  for (let m = 0; m <= now.getMonth(); m++) {
    const from = new Date(now.getFullYear(), m, 1)
    const to = new Date(now.getFullYear(), m + 1, 0, 23, 59, 59)
    const sum = invoices
      .filter((i) => i.invoiceDate >= from && i.invoiceDate <= to)
      .reduce((a, i) => a.plus(new PD(i.total)), new PD(0))
    months.push({ month: from.toLocaleString('id-ID', { month: 'short' }), revenue: Number(sum.toFixed(0)) })
  }
  return months
}

async function topSellingProducts(ctx: TenantContext, from: Date, to: Date, limit: number) {
  const deliveries = await prisma.deliveryOrderItem.findMany({
    where: {
      deliveryOrder: { tenantId: ctx.tenantId, status: 'POSTED', deliveryDate: { gte: from, lte: to } },
    },
    select: { qty: true, product: { select: { code: true, name: true } }, unitCost: true },
  })
  const soItems = await prisma.salesOrderItem.findMany({
    where: { salesOrder: { tenantId: ctx.tenantId, status: { in: ['CONFIRMED', 'PARTIALLY_DELIVERED', 'COMPLETED'] } } },
    select: { id: true, price: true, productId: true },
  })
  const priceByItem = new Map(soItems.map((i) => [i.id, new PD(i.price)]))
  const productById = new Map<string, { code: string; name: string }>()
  const agg = new Map<string, { qty: Prisma.Decimal; value: Prisma.Decimal }>()
  const doItems = await prisma.deliveryOrderItem.findMany({
    where: { deliveryOrder: { tenantId: ctx.tenantId, status: 'POSTED', deliveryDate: { gte: from, lte: to } } },
    select: { salesOrderItemId: true, productId: true, qty: true },
  })
  for (const d of doItems) {
    const price = priceByItem.get(d.salesOrderItemId) ?? new PD(0)
    const cur = agg.get(d.productId) ?? { qty: new PD(0), value: new PD(0) }
    cur.qty = cur.qty.plus(new PD(d.qty))
    cur.value = cur.value.plus(price.times(new PD(d.qty)))
    agg.set(d.productId, cur)
    void productById
  }
  const products = await prisma.product.findMany({
    where: { tenantId: ctx.tenantId, id: { in: [...agg.keys()] } },
    select: { id: true, code: true, name: true },
  })
  const nameById = new Map(products.map((p) => [p.id, { code: p.code, name: p.name }]))
  return [...agg.entries()]
    .map(([pid, v]) => ({ ...(nameById.get(pid) ?? { code: '?', name: '?' }), qtySold: v.qty.toFixed(0), revenue: v.value.toFixed(2) }))
    .sort((a, b) => Number(b.revenue) - Number(a.revenue))
    .slice(0, limit)
    .map((x) => ({ ...x, qtySold: Number(x.qtySold), revenue: Number(x.revenue) }))
}

async function slowMovingProducts(ctx: TenantContext, limit: number) {
  const cutoff = new Date(Date.now() - 30 * 86400_000)
  const balances = await prisma.stockBalance.findMany({
    where: { tenantId: ctx.tenantId, qtyOnHand: { gt: 0 } },
    include: { product: { select: { code: true, name: true } } },
  })
  const recentMoves = await prisma.stockMovement.findMany({
    where: { tenantId: ctx.tenantId, qty: { lt: 0 }, movedAt: { gte: cutoff } },
    select: { productId: true, qty: true },
  })
  const soldRecently = new Map<string, Prisma.Decimal>()
  for (const m of recentMoves) soldRecently.set(m.productId, (soldRecently.get(m.productId) ?? new PD(0)).plus(new PD(m.qty).negated()))
  return balances
    .map((b) => ({
      code: b.product.code, name: b.product.name,
      onHand: Number(new PD(b.qtyOnHand).toFixed(0)),
      value: Number(new PD(b.qtyOnHand).times(new PD(b.avgCost)).toFixed(0)),
      soldLast30Days: Number((soldRecently.get(b.productId) ?? new PD(0)).toFixed(0)),
    }))
    .filter((x) => x.soldLast30Days === 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, limit)
}

async function branchPerformance(ctx: TenantContext, from: Date, to: Date) {
  const branches = await prisma.branch.findMany({ where: { tenantId: ctx.tenantId, isActive: true } })
  const out = []
  for (const b of branches) {
    const invoices = await prisma.salesInvoice.findMany({
      where: {
        tenantId: ctx.tenantId, status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] },
        invoiceDate: { gte: from, lte: to },
        salesOrder: { warehouse: { branchId: b.id } },
      },
      select: { total: true },
    })
    const revenue = invoices.reduce((a, i) => a.plus(new PD(i.total)), new PD(0))
    out.push({ code: b.code, name: b.name, revenue: Number(revenue.toFixed(0)) })
  }
  return out.sort((a, b) => b.revenue - a.revenue)
}

/** Low-stock reorder suggestions (P1 inventory helper). */
export async function reorderSuggestions(ctx: TenantContext) {
  const balances = await prisma.stockBalance.findMany({
    where: { tenantId: ctx.tenantId },
    include: { product: { select: { code: true, name: true, minStock: true, reorderPoint: true } }, warehouse: { select: { code: true, name: true } } },
  })
  return balances
    .filter((b) => new PD(b.product.reorderPoint).greaterThan(0) && new PD(b.qtyOnHand).lessThan(new PD(b.product.reorderPoint)))
    .map((b) => ({
      productCode: b.product.code, productName: b.product.name,
      warehouse: b.warehouse.name,
      onHand: Number(new PD(b.qtyOnHand).toFixed(0)),
      reorderPoint: Number(new PD(b.product.reorderPoint).toFixed(0)),
      suggestedQty: Number(new PD(b.product.reorderPoint).times(2).minus(new PD(b.qtyOnHand)).toFixed(0)),
    }))
}
