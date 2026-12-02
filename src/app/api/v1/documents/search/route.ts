import { z } from 'zod'
import { withTenant, ok, parseBody } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { requireAiQuota, requireEntitlement } from '@/server/auth/entitlement'
import { prisma } from '@/server/db'
import { searchChunks } from '@/server/services/document-service'
import { isAIConfigured, chatComplete, AI_SYSTEM_PROMPT, type ChatMessage } from '@/server/ai/provider'

const searchSchema = z.object({
  query: z.string().min(2).max(500),
  topK: z.number().int().min(1).max(10).default(5),
})

/**
 * RAG lokal: TF-IDF cosine → top chunk, lalu (jika AI configured & kuota tersedia)
 * jawaban LLM disusun HANYA dari konteks chunk yang ditemukan.
 * Tanpa API key: hasil tetap dari pencarian lokal (answer null).
 */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'documents.view')
  await requireEntitlement(ctx.tenantId, 'documents')
  const body = await parseBody(req, searchSchema)

  const chunks = await searchChunks(ctx, body.query, body.topK)
  const results = chunks.map((c) => ({
    documentId: c.documentId,
    documentTitle: c.documentTitle,
    idx: c.idx,
    snippet: c.text.slice(0, 400),
    score: c.score,
  }))

  let answer: string | null = null
  if (isAIConfigured() && results.length > 0 && ctx.permissions.has('ai.use')) {
    const tenant = await prisma.tenant.findUnique({ where: { id: ctx.tenantId }, select: { aiEnabled: true } })
    if (tenant?.aiEnabled) {
      await requireAiQuota(ctx.tenantId)
      const context = results
        .map((r, i) => `[${i + 1}] ${r.documentTitle}\n${r.snippet}`)
        .join('\n\n')
      const messages: ChatMessage[] = [
        { role: 'system', content: AI_SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            `Pertanyaan: ${body.query}`,
            '',
            'Konteks dari Knowledge Base (potongan dokumen tenant):',
            context,
            '',
            'Instruksi: jawab HANYA dari konteks di atas; sebutkan sumber judul dokumen; jika tidak ada di konteks, katakan jujur tidak ditemukan.',
          ].join('\n'),
        },
      ]
      try {
        const res = await chatComplete(messages)
        if (res.content.trim()) {
          answer = res.content
          await prisma.aIUsageRecord.create({
            data: { tenantId: ctx.tenantId, userId: ctx.userId, feature: 'DOCUMENT', tokensIn: res.tokensIn, tokensOut: res.tokensOut, costUsd: 0 },
          })
        }
      } catch {
        answer = null // provider gagal → tetap kembalikan hasil pencarian lokal
      }
    }
  }

  return ok({ results, mode: 'local-tfidf', answer })
})
