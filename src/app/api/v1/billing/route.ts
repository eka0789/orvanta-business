import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { changePlan } from '@/server/services/billing-service'

/** Status langganan + riwayat invoice platform milik tenant ini. */
export const GET = withTenant(async (_req, ctx) => {
  requirePermission(ctx, 'billing.manage')
  const [subscription, invoices, plans, usage] = await Promise.all([
    prisma.subscription.findFirst({
      where: { tenantId: ctx.tenantId },
      orderBy: { startedAt: 'desc' },
      include: { plan: true },
    }),
    prisma.platformInvoice.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: { createdAt: 'desc' },
      include: { plan: { select: { code: true, name: true } } },
    }),
    prisma.subscriptionPlan.findMany({ where: { isActive: true }, orderBy: { priceMonthly: 'asc' } }),
    prisma.aIUsageRecord.aggregate({ _sum: { tokensIn: true, tokensOut: true }, where: { tenantId: ctx.tenantId, createdAt: { gte: new Date(Date.now() - 30 * 86400_000) } } }),
  ])
  const tenant = await prisma.tenant.findUnique({ where: { id: ctx.tenantId }, include: { _count: { select: { users: true, branches: true } } } })
  return ok({
    subscription,
    plans,
    invoices,
    usage: { aiTokensLast30d: (usage._sum.tokensIn ?? 0) + (usage._sum.tokensOut ?? 0) },
    tenant: tenant ? { name: tenant.name, users: tenant._count.users, branches: tenant._count.branches, valuationMethod: tenant.valuationMethod } : null,
  })
})

const changeSchema = z.object({ planCode: z.string() })

/** Upgrade/downgrade → invoice PENDING (transfer manual; gateway = provider abstraction). */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'billing.manage')
  const body = await parseBody(req, changeSchema)
  const result = await changePlan(ctx.tenantId, body.planCode)
  await audit(ctx, 'BILLING_CHANGE_PLAN', 'PlatformInvoice', result.invoice.id, { plan: body.planCode })
  return ok(result, 201)
})
