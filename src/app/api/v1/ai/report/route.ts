import { z } from 'zod'
import { withTenant, ok, parseBody, rateLimit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { requireAiQuota } from '@/server/auth/entitlement'
import { BusinessError } from '@/server/errors'
import { prisma } from '@/server/db'
import { profitAndLoss } from '@/server/services/finance-service'
import { isAIConfigured, chatComplete, AI_SYSTEM_PROMPT } from '@/server/ai/provider'

const schema = z.object({
  type: z.enum(['sales', 'financial', 'inventory']),
  days: z.number().int().min(1).max(365).default(30),
})

/** AI Report Generator (FR-014): laporan terstruktur dari data aktual (N hari terakhir). */
export const POST = withTenant(async (req, ctx) => {
  rateLimit(`ai-report:${ctx.tenantId}`, 10, 60_000)
  requirePermission(ctx, 'ai.use')
  const tenant = await prisma.tenant.findUnique({ where: { id: ctx.tenantId }, select: { aiEnabled: true } })
  if (!tenant?.aiEnabled) throw new BusinessError('FORBIDDEN', 'AI dinonaktifkan untuk tenant ini')
  await requireAiQuota(ctx.tenantId)

  const { type, days } = await parseBody(req, schema)
  if (type === 'financial') requirePermission(ctx, 'finance.view')
  else if (type === 'inventory') requirePermission(ctx, 'inventory.view')
  else requirePermission(ctx, 'sales.view')

  const from = new Date(Date.now() - days * 86400_000)
  const to = new Date()

  let data: Record<string, unknown> = {}
  let title = ''
  if (type === 'financial') {
    data = { ...(await profitAndLoss(ctx, from, to)) }
    title = `Laporan Keuangan ${days} Hari`
  } else if (type === 'inventory') {
    const balances = await prisma.stockBalance.findMany({
      where: { tenantId: ctx.tenantId },
      include: { product: { select: { code: true, name: true, minStock: true } } },
    })
    const total = balances.reduce((a, b) => a + Number(b.qtyOnHand) * Number(b.avgCost), 0)
    data = {
      totalNilaiPersediaan: total.toFixed(2),
      jumlahProdukBerstok: balances.length,
      lowStock: balances.filter((b) => Number(b.qtyOnHand) < Number(b.product.minStock) && Number(b.product.minStock) > 0).length,
    }
    title = `Laporan Persediaan ${days} Hari`
  } else {
    const invoices = await prisma.salesInvoice.findMany({
      where: { tenantId: ctx.tenantId, status: { in: ['POSTED', 'PARTIALLY_PAID', 'PAID'] }, invoiceDate: { gte: from, lte: to } },
      select: { total: true, paidAmount: true, returnedAmount: true, customer: { select: { name: true } } },
    })
    const revenue = invoices.reduce((a, i) => a + Number(i.total), 0)
    const collected = invoices.reduce((a, i) => a + Number(i.paidAmount), 0)
    const byCustomer = new Map<string, number>()
    for (const i of invoices) byCustomer.set(i.customer.name, (byCustomer.get(i.customer.name) ?? 0) + Number(i.total))
    data = {
      jumlahInvoice: invoices.length,
      totalPenjualan: revenue.toFixed(2),
      totalTerkumpul: collected.toFixed(2),
      pelangganTeratas: [...byCustomer.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, v]) => ({ pelanggan: n, nilai: v.toFixed(2) })),
    }
    title = `Laporan Penjualan ${days} Hari`
  }

  const sections = [
    `# ${title} — Orvanta Business`,
    `Periode: ${from.toLocaleDateString('id-ID')} – ${to.toLocaleDateString('id-ID')}`,
    '',
    '## Data (aktual, dari transaksi terposting)',
    '```json',
    JSON.stringify(data, null, 2).slice(0, 2500),
    '```',
  ]

  if (isAIConfigured()) {
    try {
      const res = await chatComplete([
        { role: 'system', content: AI_SYSTEM_PROMPT },
        { role: 'user', content: `Susun laporan naratif profesional berdasarkan data berikut:\n${JSON.stringify(data).slice(0, 3000)}` },
      ])
      if (res.content) {
        sections.push('', '## Analisis AI', res.content)
        await prisma.aIUsageRecord.create({ data: { tenantId: ctx.tenantId, userId: ctx.userId, feature: 'REPORT', tokensIn: res.tokensIn, tokensOut: res.tokensOut, costUsd: 0 } })
      }
    } catch { /* fallback tanpa narasi LLM */ }
  }

  const report = sections.join('\n')
  return ok({ title, report, data })
})
