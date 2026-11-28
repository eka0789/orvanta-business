import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseQuery } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { trialBalance, profitAndLoss, balanceSheet, arAging, apAging, cashFlow } from '@/server/services/finance-service'
import { requireEntitlement } from '@/server/auth/entitlement'

const reportQuery = z.object({
  report: z.enum(['trial-balance', 'pnl', 'balance-sheet', 'ar-aging', 'ap-aging', 'cash-flow']),
  from: z.string().optional(),
  to: z.string().optional(),
  asOf: z.string().optional(),
})

/** Unified financial reports endpoint (data: posted journals only). */
export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.view')
  await requireEntitlement(ctx.tenantId, 'finance')
  const q = parseQuery(req, reportQuery)
  const now = new Date()
  switch (q.report) {
    case 'trial-balance':
      return ok(await trialBalance(ctx, q.asOf ? new Date(q.asOf) : now))
    case 'pnl': {
      const to = q.to ? new Date(q.to) : now
      const from = q.from ? new Date(q.from) : new Date(now.getFullYear(), now.getMonth(), 1)
      return ok(await profitAndLoss(ctx, from, to))
    }
    case 'balance-sheet':
      return ok(await balanceSheet(ctx, q.asOf ? new Date(q.asOf) : now))
    case 'ar-aging':
      return ok(await arAging(ctx, q.asOf ? new Date(q.asOf) : now))
    case 'ap-aging':
      return ok(await apAging(ctx, q.asOf ? new Date(q.asOf) : now))
    case 'cash-flow': {
      const to = q.to ? new Date(q.to) : now
      const from = q.from ? new Date(q.from) : new Date(now.getFullYear(), now.getMonth(), 1)
      return ok(await cashFlow(ctx, from, to))
    }
  }
})
