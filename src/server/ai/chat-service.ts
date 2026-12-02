/**
 * AI Chat orchestrator — human-in-the-loop design:
 *  - Tools execute READ-ONLY analytics (tidak pernah posting/mutasi)
 *  - permission tetap diberlakukan per tool (RBAC AI tidak bisa melewati hak user)
 *  - Tanpa API key → local analytics mode (jawaban terstruktur dari data nyata)
 *  - Dengan API key → LLM menyusun narasi dari hasil tool (data tetap dari DB)
 *  - Semua eksekusi tool + usage tercatat (governance)
 */
import { prisma } from '@/server/db'
import { BusinessError } from '@/server/errors'
import { rateLimit } from '@/server/api'
import type { TenantContext } from '@/server/auth/session'
import { isAIConfigured, chatComplete, AI_SYSTEM_PROMPT, type ChatMessage } from './provider'
import { findTool, AI_TOOLS, type ToolDef } from './tools'
import { buildWriteProposal } from './write-tools'

function fmtRp(v: string | number): string {
  const n = typeof v === 'number' ? v : Number.parseFloat(v)
  if (Number.isNaN(n)) return String(v)
  return `Rp ${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.round(n))}`
}

/** Ekstrak argumen terstruktur (days / productCode) dari pertanyaan bahasa natural. */
export function extractToolArgs(toolName: string, message: string): Record<string, unknown> {
  if (toolName === 'forecast_product') {
    const skuMatch = message.match(/\b([A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,12})+)\b/)
    return skuMatch ? { productCode: skuMatch[1].toUpperCase() } : {}
  }
  const dayMatch = message.match(/(\d{1,3})\s*(?:hari|day|days)\b/i)
  if (dayMatch) {
    const n = Math.min(Math.max(Number.parseInt(dayMatch[1], 10), 1), 365)
    return { days: n }
  }
  if (/\b(?:minggu|week)\b/i.test(message)) return { days: 7 }
  if (/\b(?:kuartal|quarter|triwulan)\b/i.test(message)) return { days: 90 }
  if (/\b(?:tahun|year)\b/i.test(message)) return { days: 365 }
  return { days: 30 }
}

/** Susun riwayat percakapan (USER/ASSISTANT) untuk konteks multi-turn LLM. */
export function buildConversationHistory(rows: { role: string; content: string }[], maxTurns = 6): ChatMessage[] {
  return rows
    .filter((r) => r.role === 'USER' || r.role === 'ASSISTANT')
    .slice(-maxTurns)
    .map((r) => ({
      role: r.role === 'USER' ? 'user' : 'assistant',
      content: r.content.slice(0, 1500),
    }))
}

async function executeTool(ctx: TenantContext, tool: ToolDef, args: unknown): Promise<unknown> {
  const start = Date.now()
  let result: unknown = null
  let error: string | null = null
  let allowed = true
  try {
    result = await tool.execute(ctx, args)
  } catch (e) {
    error = e instanceof Error ? e.message : 'tool error'
    allowed = !(e instanceof BusinessError && e.code === 'FORBIDDEN')
    if (!(e instanceof BusinessError)) {
      await prisma.aIToolExecution.create({
        data: { tenantId: ctx.tenantId, userId: ctx.userId, tool: tool.name, argsJson: JSON.stringify(args ?? {}), allowed: true, error, durationMs: Date.now() - start },
      })
      throw e
    }
  }
  await prisma.aIToolExecution.create({
    data: {
      tenantId: ctx.tenantId, userId: ctx.userId, tool: tool.name,
      argsJson: JSON.stringify(args ?? {}), resultJson: error ? undefined : JSON.stringify(result),
      allowed, error, durationMs: Date.now() - start,
    },
  })
  if (error) throw new BusinessError(allowed ? 'TOOL_ERROR' : 'FORBIDDEN', error!)
  return result
}

/** Narasi lokal (tanpa LLM) mengikuti format master spec. */
function localNarrative(question: string, tool: ToolDef, data: unknown, tenantName: string): string {
  const rows = Array.isArray(data) ? data : null
  const obj = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  const money = (v: unknown) => fmtRp(typeof v === 'string' || typeof v === 'number' ? v : 0)
  const lines: string[] = []
  lines.push(`**Ringkasan** — menjawab: "${question}"`)
  lines.push('')
  if (obj.sekarang) {
    const cur = obj.sekarang as { revenue: string; netProfit?: string; expense?: string; marginPercent?: string }
    const prev = obj.periodeSebelumnya as { revenue: string; netProfit?: string }
    lines.push(`**Angka pendukung**`)
    lines.push(`- Pendapatan: ${fmtRp(cur.revenue)} (periode sebelumnya ${fmtRp(prev.revenue)})`)
    if (cur.expense !== undefined && cur.netProfit !== undefined) {
      lines.push(`- Beban: ${fmtRp(cur.expense)} · Laba bersih: ${fmtRp(cur.netProfit)} (margin ${cur.marginPercent ?? '0'}%)`)
    }
  } else if (obj.totalNilaiPersediaan) {
    lines.push(`**Angka pendukung**`)
    lines.push(`- Total nilai persediaan: ${fmtRp(obj.totalNilaiPersediaan as string)}`)
    const per = obj.perGudang as { gudang: string; nilaiRp: string }[] | undefined
    for (const g of per ?? []) lines.push(`  - ${g.gudang}: ${fmtRp(g.nilaiRp)}`)
  } else if (obj.piutangTertunda !== undefined) {
    lines.push(`**Angka pendukung**`)
    lines.push(`- Piutang pelanggan tertunda: ${money(obj.piutangTertunda)}`)
    lines.push(`- Utang supplier tertunda: ${money(obj.utangSupplier)}`)
  } else if (obj.akun) {
    const accs = obj.akun as { akun: string; saldo: string }[]
    lines.push(`**Angka pendukung**`)
    for (const a of accs) lines.push(`- ${a.akun}: ${fmtRp(a.saldo)}`)
    lines.push(`- Total: ${money(obj.total)}`)
  } else if (rows) {
    lines.push(`**Angka pendukung** (${rows.length} baris)`)
    for (const r of rows.slice(0, 8)) {
      lines.push(`- ${Object.entries(r as Record<string, unknown>).map(([k, v]) => `${k}: ${typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) && /rp|nilai|pendapatan/i.test(k) ? fmtRp(v) : String(v)}`).join(' · ')}`)
    }
  } else if (obj.permintaanHarianRata2 !== undefined) {
    lines.push(`**Angka pendukung (prediksi statistik)**`)
    lines.push(`- Permintaan harian rata-rata: ${obj.permintaanHarianRata2} unit (tren ${String(obj.tren)})`)
    lines.push(`- Stok tersedia: ${String(obj.stokTersedia)} dari ${String(obj.stokOnHand)} on-hand`)
    lines.push(`- Estimasi habis: ${obj.estimasiHariHabis ?? '—'} hari${obj.estimasiTanggalHabis ? ` (${new Date(String(obj.estimasiTanggalHabis)).toLocaleDateString('id-ID')})` : ''}`)
    lines.push(`- Safety stock disarankan: ${String(obj.safetyStockSaran)} · Reorder point disarankan: ${String(obj.reorderPointSaran)}`)
  } else if (obj.totalDebit !== undefined) {
    lines.push(`**Angka pendukung**`)
    lines.push(`- Total debit: ${money(obj.totalDebit)} · Total kredit: ${money(obj.totalKredit)}`)
    lines.push(`- Seimbang: ${obj.seimbang ? 'YA ✓' : 'TIDAK (periksa ledger!)'}`)
  }
  lines.push('')
  lines.push(`**Temuan utama** — hasil di atas dihitung langsung dari transaksi terposting (bukan estimasi, kecuali bagian prediksi stok yang bersifat statistik).`)
  lines.push(`**Rekomendasi** — gunakan angka di atas untuk keputusan; untuk aksi tulis (posting/pembayaran), tetap melalui modul terkait dengan approval.`)
  lines.push(`**Sumber data & periode** — Orvanta Business database (tenant ${tenantName}), tool: ${tool.name}, dihitung pada ${new Date().toLocaleString('id-ID')}.`)
  lines.push(`**Kelengkapan data** — lengkap untuk periode transaksi tercatat.`)
  return lines.join('\n')
}

export async function aiChat(ctx: TenantContext, input: { message: string; conversationId?: string }) {
  const tenant = await prisma.tenant.findUnique({ where: { id: ctx.tenantId }, select: { aiEnabled: true } })
  if (!tenant?.aiEnabled) throw new BusinessError('FORBIDDEN', 'AI dinonaktifkan untuk tenant ini')
  if (!ctx.permissions.has('ai.use')) throw new BusinessError('FORBIDDEN', 'Missing permission: ai.use')
  rateLimit(`ai:${ctx.tenantId}:${ctx.userId}`, 30, 60_000)
  const { requireAiQuota } = await import('@/server/auth/entitlement')
  await requireAiQuota(ctx.tenantId)
  const message = input.message.trim().slice(0, 2000)
  if (message.length < 2) throw new BusinessError('VALIDATION_ERROR', 'Pesan terlalu pendek')

  // conversation
  let conversationId = input.conversationId
  if (conversationId) {
    const conv = await prisma.aIConversation.findFirst({ where: { id: conversationId, tenantId: ctx.tenantId, userId: ctx.userId } })
    if (!conv) throw new BusinessError('NOT_FOUND', 'Conversation not found')
  } else {
    const conv = await prisma.aIConversation.create({
      data: { tenantId: ctx.tenantId, userId: ctx.userId, title: message.slice(0, 60) },
    })
    conversationId = conv.id
  }
  await prisma.aIMessage.create({ data: { conversationId, role: 'USER', content: message } })

  // human-in-the-loop: write intent → proposal saja (tidak dieksekusi)
  const write = await buildWriteProposal(ctx, message)
  if (write) {
    await prisma.aIMessage.create({ data: { conversationId, role: 'ASSISTANT', content: write.answer, metaJson: JSON.stringify({ proposal: write.proposal }) } })
    await prisma.aIUsageRecord.create({ data: { tenantId: ctx.tenantId, userId: ctx.userId, feature: 'CHAT_PROPOSAL', tokensIn: 0, tokensOut: 0, costUsd: 0 } })
    return { conversationId, answer: write.answer, tool: null, mode: 'proposal' as const, proposal: write.proposal }
  }

  const tool = findTool(message)
  let answer: string
  let tokensIn = 0
  let tokensOut = 0
  let toolName: string | null = null

  if (!tool) {
    answer = [
      'Saya belum memahami pertanyaan itu secara spesifik. Pertanyaan yang saya bisa jawab (dari data aktual):',
      ...AI_TOOLS.map((t) => `- ${t.description}`),
      '',
      'Coba contoh: "Berapa omzet bulan ini?", "Cabang mana performanya terbaik?", "Produk apa yang paling banyak terjual?", "Prediksi stok MI-GOR-85".',
    ].join('\n')
  } else {
    toolName = tool.name
    const data = await executeTool(ctx, tool, extractToolArgs(tool.name, message))
    if (isAIConfigured()) {
      const priorRows = await prisma.aIMessage.findMany({
        where: { conversationId },
        orderBy: { createdAt: 'desc' },
        skip: 1, // lewati pesan USER yang baru saja disimpan
        take: 6,
        select: { role: true, content: true },
      })
      const history = buildConversationHistory([...priorRows].reverse())
      const contextJson = JSON.stringify(data).slice(0, 6000)
      const messages: ChatMessage[] = [
        { role: 'system', content: AI_SYSTEM_PROMPT },
        ...history,
        { role: 'user', content: `Pertanyaan: ${message}\n\nHasil tool ${tool.name} (data aktual dari database):\n${contextJson}\n\nSusun jawaban sesuai format aturan sistem.` },
      ]
      try {
        const res = await chatComplete(messages)
        answer = res.content
        tokensIn = res.tokensIn
        tokensOut = res.tokensOut
      } catch {
        answer = localNarrative(message, tool, data, ctx.tenantName) + '\n\n_(Provider AI gagal dihubungi — jawaban dari mode analitik lokal.)_'
      }
    } else {
      answer = localNarrative(message, tool, data, ctx.tenantName)
    }
  }

  await prisma.aIMessage.create({ data: { conversationId, role: 'ASSISTANT', content: answer, metaJson: toolName ? JSON.stringify({ tool: toolName }) : undefined, tokensIn, tokensOut } })
  await prisma.aIUsageRecord.create({
    data: { tenantId: ctx.tenantId, userId: ctx.userId, feature: 'CHAT', tokensIn, tokensOut, costUsd: 0 },
  })

  return { conversationId, answer, tool: toolName, mode: isAIConfigured() ? ('llm' as const) : ('local-analytics' as const), proposal: null }
}

export async function getConversation(ctx: TenantContext, conversationId: string) {
  const conv = await prisma.aIConversation.findFirst({ where: { id: conversationId, tenantId: ctx.tenantId, userId: ctx.userId } })
  if (!conv) throw new BusinessError('NOT_FOUND', 'Conversation not found')
  const messages = await prisma.aIMessage.findMany({ where: { conversationId }, orderBy: { createdAt: 'asc' }, take: 100 })
  return { conversation: conv, messages }
}

export { findWriteIntent, executeWriteAction } from './write-tools'
