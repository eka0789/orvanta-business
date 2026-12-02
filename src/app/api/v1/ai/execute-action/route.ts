import { z } from 'zod'
import { withTenant, ok, parseBody, rateLimit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { executeWriteAction } from '@/server/ai/write-tools'

const schema = z.object({
  tool: z.string(),
  confirm: z.literal(true), // wajib eksplisit — human-in-the-loop
  args: z.record(z.string(), z.unknown()).default({}),
})

/** Eksekusi aksi tulis AI HANYA setelah konfirmasi eksplisit manusia (confirm: true). */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'ai.use')
  rateLimit(`ai-exec:${ctx.tenantId}:${ctx.userId}`, 10, 60_000)
  const body = await parseBody(req, schema)
  const result = await executeWriteAction(ctx, body.tool, body.args)
  return ok(result, 201)
})

/** Daftar write tool yang tersedia (untuk UI). */
export const GET = withTenant(async (_req, ctx) => {
  requirePermission(ctx, 'ai.use')
  const { WRITE_TOOLS } = await import('@/server/ai/write-tools')
  return ok({
    tools: WRITE_TOOLS.map((t) => ({ name: t.name, title: t.title, permission: t.permission, allowed: ctx.permissions.has(t.permission as never) })),
  })
})
