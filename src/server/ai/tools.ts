/**
 * Predefined AI tools — TIDAK ADA akses SQL bebas untuk LLM (master spec §7).
 * Setiap tool: tenant-scoped dari ctx, permission dicek, dieksekusi + dilog.
 */
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/server/db'
import { requirePermission, requireAnyPermission } from '@/server/auth/permissions'
import { profitAndLoss, trialBalance } from '@/server/services/finance-service'
import { forecastProduct } from './forecast-service'
import type { TenantContext } from '@/server/auth/session'

const PD = Prisma.Decimal

export interface ToolDef {
  name: string
  description: string
  /** intent keywords (id-ID + en), lowercase */
  keywords: string[]
  args: z.ZodTypeAny
  execute: (ctx: TenantContext, args: unknown) => Promise<unknown>
}

const rangeArgs = z.object({
  days: z.number().int().min(1).max(365).default(30).describe('periode N hari terakhir'),
})

function lastDays(n: number): { from: Date; to: Date } {
  const to = new Date()
  const from = new Date(to.getTime() - n * 86400_000)
  return { from, to }
}

export const AI_TOOLS: ToolDef[] = [
  {
    name: 'get_revenue_profit',
    description: 'Pendapatan, beban, dan laba bersih periode N hari terakhir + perbandingan periode sebelumnya',
    keywords: ['omzet', 'pendapatan', 'revenue', 'penjualan berapa', 'laba', 'profit', 'untung', 'rugi', 'margin'],
    args: rangeArgs,
    execute: async (ctx, args) => {
      requireAnyPermission(ctx, ['finance.view', 'sales.view'])
      const { days } = z.parse(rangeArgs, args)
      const { from, to } = lastDays(days)
      const span = to.getTime() - from.getTime()
      const prev = await profitAndLoss(ctx, new Date(from.getTime() - span), from)
      const cur = await profitAndLoss(ctx, from, to)
      if (!ctx.permissions.has('finance.view')) {
        return {
          periode: { from: from.toISOString(), to: to.toISOString() },
          sekarang: { from: cur.from, to: cur.to, revenue: cur.revenue, revenueRows: cur.revenueRows },
          periodeSebelumnya: { revenue: prev.revenue },
        }
      }
      return { periode: { from: from.toISOString(), to: to.toISOString() }, sekarang: cur, periodeSebelumnya: { revenue: prev.revenue, netProfit: prev.netProfit } }
    },
  },
  {
    name: 'get_cash_balance',
    description: 'Saldo kas & bank per akun',
    keywords: ['kas', 'bank', 'saldo cash', 'cash balance', 'uang di bank'],
    args: z.object({}),
    execute: async (ctx) => {
      requirePermission(ctx, 'finance.view')
      const accounts = await prisma.account.findMany({ where: { tenantId: ctx.tenantId, type: 'ASSET', subtype: { in: ['CASH', 'BANK'] } } })
      const out = []
      for (const a of accounts) {
        const lines = await prisma.journalLine.findMany({ where: { accountId: a.id, entry: { tenantId: ctx.tenantId, status: { in: ['POSTED', 'REVERSED'] } } }, select: { debit: true, credit: true } })
        const bal = lines.reduce((x, l) => x.plus(new PD(l.debit)).minus(new PD(l.credit)), new PD(0))
        out.push({ akun: a.name, kode: a.code, saldo: bal.toFixed(2) })
      }
      return { akun: out, total: out.reduce((a, o) => a.plus(o.saldo), new PD(0)).toFixed(2) }
    },
  },
  {
    name: 'get_ar_ap_summary',
    description: 'Total piutang pelanggan (AR) dan utang supplier (AP) yang belum diselesaikan',
    keywords: ['piutang', 'piutang pelanggan', 'piutang yang belum', 'belum dibayar', 'receivable', 'utang supplier', 'utang usaha', 'hutang supplier', 'payable', 'accounts receivable', 'accounts payable'],
    args: z.object({}),
    execute: async (ctx) => {
      requirePermission(ctx, 'finance.view')
      const ar = await prisma.salesInvoice.aggregate({ _sum: { total: true, paidAmount: true, returnedAmount: true }, where: { tenantId: ctx.tenantId, status: { in: ['POSTED', 'PARTIALLY_PAID'] } } })
      const ap = await prisma.supplierInvoice.aggregate({ _sum: { total: true, paidAmount: true, returnedAmount: true }, where: { tenantId: ctx.tenantId, status: { in: ['POSTED', 'PARTIALLY_PAID'] } } })
      const arOut = new PD(ar._sum.total ?? 0).minus(new PD(ar._sum.paidAmount ?? 0)).minus(new PD(ar._sum.returnedAmount ?? 0))
      const apOut = new PD(ap._sum.total ?? 0).minus(new PD(ap._sum.paidAmount ?? 0)).minus(new PD(ap._sum.returnedAmount ?? 0))
      return { piutangTertunda: arOut.toFixed(2), utangSupplier: apOut.toFixed(2) }
    },
  },
  {
    name: 'get_top_products',
    description: 'Produk paling banyak terjual berdasarkan nilai pengiriman N hari terakhir',
    keywords: ['produk terlaris', 'paling banyak terjual', 'top product', 'best seller', 'terjual terbanyak'],
    args: rangeArgs,
    execute: async (ctx, args) => {
      requirePermission(ctx, 'sales.view')
      const { days } = z.parse(rangeArgs, args)
      const { from, to } = lastDays(days)
      const doItems = await prisma.deliveryOrderItem.findMany({
        where: { deliveryOrder: { tenantId: ctx.tenantId, status: 'POSTED', deliveryDate: { gte: from, lte: to } } },
        select: { qty: true, productId: true, salesOrderItemId: true },
      })
      const soItemIds = doItems.map((d) => d.salesOrderItemId)
      const soItems = await prisma.salesOrderItem.findMany({ where: { id: { in: soItemIds } }, select: { id: true, price: true } })
      const priceBy = new Map(soItems.map((i) => [i.id, new PD(i.price)]))
      const products = await prisma.product.findMany({ where: { tenantId: ctx.tenantId }, select: { id: true, code: true, name: true } })
      const nameById = new Map(products.map((p) => [p.id, p]))
      const agg = new Map<string, { qty: Prisma.Decimal; value: Prisma.Decimal }>()
      for (const d of doItems) {
        const cur = agg.get(d.productId) ?? { qty: new PD(0), value: new PD(0) }
        cur.qty = cur.qty.plus(new PD(d.qty))
        cur.value = cur.value.plus((priceBy.get(d.salesOrderItemId) ?? new PD(0)).times(new PD(d.qty)))
        agg.set(d.productId, cur)
      }
      return [...agg.entries()]
        .map(([pid, v]) => ({ produk: nameById.get(pid)?.name ?? pid, kode: nameById.get(pid)?.code, qty: v.qty.toFixed(0), nilaiRp: v.value.toFixed(0) }))
        .sort((a, b) => Number(b.nilaiRp) - Number(a.nilaiRp))
        .slice(0, 10)
    },
  },
  {
    name: 'get_stock_value',
    description: 'Total nilai persediaan (qty on-hand × harga rata-rata) di semua gudang',
    keywords: ['nilai stok', 'nilai persediaan', 'stock value', 'persediaan berapa'],
    args: z.object({}),
    execute: async (ctx) => {
      requirePermission(ctx, 'inventory.view')
      const balances = await prisma.stockBalance.findMany({
        where: { tenantId: ctx.tenantId },
        include: { warehouse: { select: { name: true } }, product: { select: { name: true, code: true } } },
      })
      const total = balances.reduce((a, b) => a.plus(new PD(b.qtyOnHand).times(new PD(b.avgCost))), new PD(0))
      const byWarehouse = new Map<string, Prisma.Decimal>()
      for (const b of balances) byWarehouse.set(b.warehouse.name, (byWarehouse.get(b.warehouse.name) ?? new PD(0)).plus(new PD(b.qtyOnHand).times(new PD(b.avgCost))))
      return {
        totalNilaiPersediaan: total.toFixed(2),
        perGudang: [...byWarehouse.entries()].map(([g, v]) => ({ gudang: g, nilaiRp: v.toFixed(2) })),
      }
    },
  },
  {
    name: 'get_low_stock',
    description: 'Produk dengan stok di bawah minimum / reorder point',
    keywords: ['stok menipis', 'menipis', 'stok minimum', 'low stock', 'reorder point', 'stok hampir habis', 'stok kurang'],
    args: z.object({}),
    execute: async (ctx) => {
      requirePermission(ctx, 'inventory.view')
      const balances = await prisma.stockBalance.findMany({
        where: { tenantId: ctx.tenantId },
        include: { product: { select: { code: true, name: true, minStock: true, reorderPoint: true } }, warehouse: { select: { name: true } } },
      })
      return balances
        .filter((b) => new PD(b.qtyOnHand).lessThan(new PD(b.product.minStock)))
        .map((b) => ({ produk: b.product.name, kode: b.product.code, gudang: b.warehouse.name, onHand: new PD(b.qtyOnHand).toFixed(0), minimum: new PD(b.product.minStock).toFixed(0) }))
        .slice(0, 15)
    },
  },
  {
    name: 'get_branch_performance',
    description: 'Perbandingan performa pendapatan antar cabang periode N hari',
    keywords: ['cabang', 'branch', 'performa cabang', 'cabang terbaik', 'perbandingan cabang'],
    args: rangeArgs,
    execute: async (ctx, args) => {
      requireAnyPermission(ctx, ['dashboard.view', 'sales.view'])
      const { days } = z.parse(rangeArgs, args)
      const { from, to } = lastDays(days)
      const branches = await prisma.branch.findMany({ where: { tenantId: ctx.tenantId, isActive: true } })
      const out = []
      for (const b of branches) {
        const invoices = await prisma.salesInvoice.findMany({
          where: { tenantId: ctx.tenantId, status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] }, invoiceDate: { gte: from, lte: to }, salesOrder: { warehouse: { branchId: b.id } } },
          select: { total: true },
        })
        const revenue = invoices.reduce((a, i) => a.plus(new PD(i.total)), new PD(0))
        out.push({ cabang: b.name, jumlahInvoice: invoices.length, pendapatanRp: revenue.toFixed(0) })
      }
      return out.sort((a, b) => Number(b.pendapatanRp) - Number(a.pendapatanRp))
    },
  },
  {
    name: 'get_top_customers',
    description: 'Pelanggan dengan transaksi (invoice terposting) terbesar periode N hari',
    keywords: ['pelanggan', 'customer', 'pembeli terbesar', 'top customer'],
    args: rangeArgs,
    execute: async (ctx, args) => {
      requirePermission(ctx, 'sales.view')
      const { days } = z.parse(rangeArgs, args)
      const { from, to } = lastDays(days)
      const invoices = await prisma.salesInvoice.findMany({
        where: { tenantId: ctx.tenantId, status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] }, invoiceDate: { gte: from, lte: to } },
        select: { total: true, customer: { select: { code: true, name: true } } },
      })
      const agg = new Map<string, { name: string; total: Prisma.Decimal; count: number }>()
      for (const inv of invoices) {
        const cur = agg.get(inv.customer.code) ?? { name: inv.customer.name, total: new PD(0), count: 0 }
        cur.total = cur.total.plus(new PD(inv.total))
        cur.count += 1
        agg.set(inv.customer.code, cur)
      }
      return [...agg.entries()]
        .map(([code, v]) => ({ kode: code, pelanggan: v.name, jumlahInvoice: v.count, nilaiRp: v.total.toFixed(0) }))
        .sort((a, b) => Number(b.nilaiRp) - Number(a.nilaiRp))
        .slice(0, 10)
    },
  },
  {
    name: 'forecast_product',
    description: 'Prediksi kebutuhan produk: permintaan harian, safety stock, estimasi tanggal habis, rekomendasi reorder (statistik, bukan LLM)',
    keywords: ['prediksi', 'forecast', 'kapan habis', 'stockout', 'reorder kapan', 'kebutuhan barang'],
    args: z.object({ productCode: z.string().optional().describe('kode/SKU produk; kosong = 10 produk paling berisiko') }),
    execute: async (ctx, args) => {
      requirePermission(ctx, 'inventory.view')
      const { productCode } = z.parse(z.object({ productCode: z.string().optional() }), args)
      if (productCode) {
        const product = await prisma.product.findFirst({ where: { tenantId: ctx.tenantId, code: productCode.toUpperCase() } })
        if (!product) return { error: `Produk ${productCode} tidak ditemukan` }
        return forecastProduct(ctx, product.id)
      }
      // ringkas: semua produk → urutkan sisa hari terkecil
      const products = await prisma.product.findMany({ where: { tenantId: ctx.tenantId, type: 'GOODS', status: 'ACTIVE' }, select: { id: true, code: true, name: true } })
      const results = []
      for (const p of products.slice(0, 30)) {
        try {
          const f = await forecastProduct(ctx, p.id)
          results.push({ ...f })
        } catch { /* skip produk tanpa data */ }
      }
      return results
        .filter((r) => r.estimasiHariHabis !== null)
        .sort((a, b) => (a.estimasiHariHabis ?? 9999) - (b.estimasiHariHabis ?? 9999))
        .slice(0, 10)
    },
  },
  {
    name: 'get_trial_balance_check',
    description: 'Verifikasi keseimbangan buku besar (debit == kredit) + total',
    keywords: ['neraca saldo', 'trial balance', 'seimbang', 'balance check'],
    args: z.object({}),
    execute: async (ctx) => {
      requirePermission(ctx, 'finance.view')
      const tb = await trialBalance(ctx, new Date())
      return { totalDebit: tb.totalDebit, totalKredit: tb.totalCredit, seimbang: tb.totalDebit === tb.totalCredit, jumlahAkun: tb.rows.length }
    },
  },
]

export function findTool(message: string): ToolDef | null {
  const text = message.toLowerCase()
  let best: { tool: ToolDef; score: number } | null = null
  for (const tool of AI_TOOLS) {
    let score = 0
    for (const k of tool.keywords) if (text.includes(k)) score += k.length
    if (score > 0 && (!best || score > best.score)) best = { tool, score }
  }
  return best?.tool ?? null
}
