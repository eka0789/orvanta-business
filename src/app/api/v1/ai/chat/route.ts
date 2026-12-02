import { z } from 'zod'
import { withTenant, ok, parseBody } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { aiChat, getConversation } from '@/server/ai/chat-service'
import { isAIConfigured } from '@/server/ai/provider'

const chatSchema = z.object({
  message: z.string().min(2).max(2000),
  conversationId: z.string().optional(),
})

export const POST = withTenant(async (req, ctx) => {
  const body = await parseBody(req, chatSchema)
  const result = await aiChat(ctx, body)
  return ok(result, 201)
})

/** Riwayat percakapan + status konfigurasi AI untuk UI. */
export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'ai.use')
  const conversationId = new URL(req.url).searchParams.get('conversationId')
  const recent = await prisma.aIConversation.findMany({
    where: { tenantId: ctx.tenantId, userId: ctx.userId },
    orderBy: { createdAt: 'desc' },
    take: 15,
    select: { id: true, title: true, createdAt: true },
  })
  const conversation = conversationId ? await getConversation(ctx, conversationId) : null
  return ok({
    configured: isAIConfigured(),
    conversations: recent,
    ...conversation,
  })
})
