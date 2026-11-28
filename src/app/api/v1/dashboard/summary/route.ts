import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseQuery } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { dashboardSummary, resolveRange, reorderSuggestions } from '@/server/services/dashboard-service'

const querySchema = z.object({
  preset: z.string().default('this_month'),
  from: z.string().optional(),
  to: z.string().optional(),
  branchId: z.string().optional(),
  warehouseId: z.string().optional(),
})

export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'dashboard.view')
  const q = parseQuery(req, querySchema)
  const range = resolveRange(q.preset, q.from, q.to)
  const [summary, reorder] = await Promise.all([
    dashboardSummary(ctx, range, q.branchId, q.warehouseId),
    reorderSuggestions(ctx),
  ])
  return ok({ ...summary, reorderSuggestions: reorder.slice(0, 6) })
})
