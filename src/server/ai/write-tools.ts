/**
 * AI write-action tools — HUMAN-IN-THE-LOOP (master spec §7 Feature 7).
 * AI hanya MENGUSULKAN; eksekusi butuh POST /ai/execute-action eksplisit dari UI
 * (tombol "Setujui & Jalankan"), permission dicek ulang saat eksekusi,
 * hasil selalu DRAFT/tugas (tidak pernah posting jurnal/mutasi stok langsung).
 * Semua eksekusi tercatat di AIToolExecution + audit log.
 */
import { z } from 'zod'
import { prisma } from '@/server/db'
import { BusinessError } from '@/server/errors'
import { requirePermission } from '@/server/auth/permissions'
import { nextDocNumber } from '@/server/services/numbering'
import { audit } from '@/server/api'
import { D, DOC_TYPE } from '@/server/domain/enums'
import { Prisma } from '@prisma/client'
import type { TenantContext } from '@/server/auth/session'

const PD = Prisma.Decimal

const reorderArgsSchema = z.object({
  branchId: z.string().min(1),
  items: z.array(z.object({
    productId: z.string().min(1),
    qty: z.number().positive(),
    estPrice: z.number().nonnegative().default(0),
  })).min(1).max(100),
})

export interface WriteToolDef {
  name: string
  title: string
  keywords: string[]
  permission: string
  /** bangun args dari pesan user + data aktual */
  build: (ctx: TenantContext, message: string) => Promise<{ args: Record<string, unknown>; preview: string; description: string }>
  execute: (ctx: TenantContext, args: Record<string, unknown>) => Promise<{ created: string; code?: string; link?: string }>
}

export const WRITE_TOOLS: WriteToolDef[] = [
  {
    name: 'create_stock_reorder_draft',
    title: 'Buat Draft Purchase Request (restock otomatis)',
    keywords: ['buatkan pr', 'buat purchase request', 'restock', 'buatkan draft pembelian', 'reorder draft'],
    permission: 'purchasing.pr.create',
    build: async (ctx) => {
      requirePermission(ctx, 'purchasing.pr.create')
      const balances = await prisma.stockBalance.findMany({
        where: { tenantId: ctx.tenantId },
        include: { product: { select: { id: true, code: true, name: true, reorderPoint: true, baseUnitId: true } }, warehouse: { select: { id: true, branchId: true, code: true } } },
        take: 300,
      })
      const critical = balances
        .filter((b) => new PD(b.qtyOnHand).lt(new PD(b.product.reorderPoint)) && new PD(b.product.reorderPoint).gt(0))
        .sort((a, b) => new PD(a.qtyOnHand).div(a.product.reorderPoint).minus(new PD(b.qtyOnHand).div(b.product.reorderPoint)).toNumber())
        .slice(0, 6)
      if (critical.length === 0) throw new BusinessError('BUSINESS_RULE', 'Tidak ada produk di bawah reorder point saat ini')
      // kelompokkan per warehouse dominan
      const whId = critical[0].warehouse.id
      const branch = await prisma.branch.findFirst({ where: { id: critical[0].warehouse.branchId, tenantId: ctx.tenantId } })
      const items = critical
        .filter((b) => b.warehouse.id === whId)
        .map((b) => ({
          productId: b.product.id,
          code: b.product.code,
          name: b.product.name,
          qty: Math.max(Number(new PD(b.product.reorderPoint).times(2).minus(new PD(b.qtyOnHand)).toFixed(0)), 1),
          estPrice: 0,
        }))
      const args = { branchId: branch?.id, warehouseId: whId, items }
      const preview = [
        `Draft PR untuk gudang ${critical[0].warehouse.code} — ${items.length} produk:`,
        ...items.map((i) => `  • ${i.code} ${i.name} — qty ${i.qty} (est. harga mengikuti PR)`),
        'Status: DRAFT (belum diajukan approval — Anda bisa review & submit di modul Purchasing).',
      ].join('\n')
      return { args, preview, description: `Membuat draft Purchase Request untuk ${items.length} produk di bawah reorder point` }
    },
    execute: async (ctx, args) => {
      requirePermission(ctx, 'purchasing.pr.create')
      const parsed = reorderArgsSchema.safeParse(args)
      if (!parsed.success) throw new BusinessError('VALIDATION_ERROR', 'Argumen draft PR tidak valid')
      const { branchId, items } = parsed.data
      const uniqueProductIds = [...new Set(items.map((i) => i.productId))]
      const result = await prisma.$transaction(async (tx) => {
        const [branch, validProducts] = await Promise.all([
          tx.branch.findFirst({ where: { id: branchId, tenantId: ctx.tenantId } }),
          tx.product.findMany({ where: { id: { in: uniqueProductIds }, tenantId: ctx.tenantId }, select: { id: true } }),
        ])
        if (!branch) throw new BusinessError('NOT_FOUND', 'Branch tidak ditemukan')
        if (validProducts.length !== uniqueProductIds.length) {
          throw new BusinessError('NOT_FOUND', 'Ada produk yang tidak ditemukan di tenant ini')
        }
        const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.PR)
        const pr = await tx.purchaseRequest.create({
          data: {
            tenantId: ctx.tenantId, code, branchId, requestDate: new Date(),
            neededBy: new Date(Date.now() + 7 * 86400_000),
            notes: 'Draft dibuat oleh AI Assistant — review sebelum submit approval',
            status: 'DRAFT', requestedBy: ctx.userId,
            items: { create: items.map((i) => ({ productId: i.productId, qty: D(i.qty), estPrice: D(i.estPrice) })) },
          },
        })
        return pr
      })
      await audit(ctx, 'AI_CREATE_DRAFT', 'PurchaseRequest', result.id, { code: result.code })
      return { created: 'PurchaseRequest', code: result.code, link: '/purchases/requests' }
    },
  },
  {
    name: 'create_follow_up_task',
    title: 'Buat tugas follow-up',
    keywords: ['buatkan tugas', 'follow up', 'follow-up', 'ingatkan saya', 'buat task'],
    permission: 'crm.view',
    build: async (ctx, message) => {
      requirePermission(ctx, 'crm.view')
      const title = message.slice(0, 120) || 'Follow-up'
      const args = { title, body: message, dueDate: new Date(Date.now() + 3 * 86400_000).toISOString() }
      const preview = `Task: "${title}" — due ${new Date(args.dueDate).toLocaleDateString('id-ID')} (OPEN).`
      return { args, preview, description: 'Membuat tugas follow-up' }
    },
    execute: async (ctx, args) => {
      requirePermission(ctx, 'crm.view')
      const { title, body, dueDate } = args as { title: string; body?: string; dueDate?: string }
      const task = await prisma.task.create({
        data: {
          tenantId: ctx.tenantId, title: String(title || 'Follow-up').slice(0, 200),
          body: body ? String(body).slice(0, 500) : undefined,
          dueDate: dueDate ? new Date(dueDate) : undefined,
          createdBy: `ai:${ctx.userId}`,
        },
      })
      await audit(ctx, 'AI_CREATE_TASK', 'Task', task.id, { title })
      return { created: 'Task', code: task.id.slice(-6).toUpperCase(), link: '/ai' }
    },
  },
  {
    name: 'draft_expense_summary',
    title: 'Susun draft catatan jurnal (preview saja)',
    keywords: ['draft jurnal', 'catat beban', 'usulkan jurnal'],
    permission: 'finance.journal.create',
    build: async (ctx, message) => {
      requirePermission(ctx, 'finance.journal.create')
      // ekstrak nominal terbesar dari pesan untuk preview; user lengkapi manual di modul Finance
      const m = message.match(/(\d[\d.,]*)/)
      const amount = m ? Number(m[1].replace(/\./g, '').replace(/,/g, '')) : 0
      const args = { suggestedAmount: amount, note: message.slice(0, 200) }
      const preview = `Saran entri: Dr beban / Cr kas-bank sebesar ${amount ? new Intl.NumberFormat('id-ID').format(amount) : '(isi manual)'}. AI tidak memposting jurnal — masukkan melalui modul Finance → Journal Entries (butuh finance.journal.post).`
      return { args, preview, description: 'Menyusun saran jurnal (tanpa memposting)' }
    },
    execute: async (ctx, args) => {
      requirePermission(ctx, 'finance.journal.create')
      // execute hanya mencatat notifikasi pengingat — tetap tidak memposting
      await prisma.notification.create({
        data: {
          tenantId: ctx.tenantId, userId: ctx.userId, type: 'AI_JOURNAL_DRAFT',
          title: 'Saran jurnal AI', body: String((args as { note?: string }).note ?? '').slice(0, 300),
          link: '/finance/journals',
        },
      })
      await audit(ctx, 'AI_JOURNAL_SUGGESTION', 'Notification', undefined, args)
      return { created: 'Notification', link: '/finance/journals' }
    },
  },
]

export function findWriteIntent(message: string): WriteToolDef | null {
  const text = message.toLowerCase()
  let best: { tool: WriteToolDef; score: number } | null = null
  for (const tool of WRITE_TOOLS) {
    let score = 0
    for (const k of tool.keywords) if (text.includes(k)) score += k.length
    if (score > 0 && (!best || score > best.score)) best = { tool, score }
  }
  return best?.tool ?? null
}

/** Bangun proposal tanpa mengeksekusi. */
export async function buildWriteProposal(ctx: TenantContext, message: string) {
  const tool = findWriteIntent(message)
  if (!tool) return null
  const { args, preview, description } = await tool.build(ctx, message)
  const proposal = { tool: tool.name, title: tool.title, description, args, preview }
  return { proposal, answer: [
    `**Usulan aksi** — ${description}`,
    '',
    '```',
    preview,
    '```',
    '',
    'AI **tidak menjalankan** aksi ini otomatis. Klik **"Setujui & Jalankan"** untuk membuat dokumen DRAFT, atau abaikan. Semua hasil berstatus draft/tugas dan tetap melalui alur approval manusia.',
  ].join('\n') }
}

/** Eksekusi setelah konfirmasi eksplisit manusia dari UI. */
export async function executeWriteAction(ctx: TenantContext, toolName: string, args: Record<string, unknown>) {
  requirePermission(ctx, 'ai.use')
  const tenant = await prisma.tenant.findUnique({ where: { id: ctx.tenantId }, select: { aiEnabled: true } })
  if (!tenant?.aiEnabled) throw new BusinessError('FORBIDDEN', 'AI dinonaktifkan untuk tenant ini')
  const tool = WRITE_TOOLS.find((t) => t.name === toolName)
  if (!tool) throw new BusinessError('NOT_FOUND', `Write tool tidak dikenal: ${toolName}`)
  requirePermission(ctx, tool.permission as never)
  const start = Date.now()
  try {
    const result = await tool.execute(ctx, args)
    await prisma.aIToolExecution.create({
      data: { tenantId: ctx.tenantId, userId: ctx.userId, tool: toolName, argsJson: JSON.stringify(args), resultJson: JSON.stringify(result), allowed: true, durationMs: Date.now() - start },
    })
    return result
  } catch (e) {
    await prisma.aIToolExecution.create({
      data: { tenantId: ctx.tenantId, userId: ctx.userId, tool: toolName, argsJson: JSON.stringify(args), allowed: true, error: e instanceof Error ? e.message : 'error', durationMs: Date.now() - start },
    })
    throw e
  }
}
