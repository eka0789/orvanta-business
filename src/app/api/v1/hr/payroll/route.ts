import { z } from 'zod'
import { withTenant, ok, parseBody, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { requireEntitlement } from '@/server/auth/entitlement'
import { generatePayroll, postPayroll } from '@/server/services/hr-service'

export const GET = withTenant(async (_req, ctx) => {
  requirePermission(ctx, 'hr.view')
  await requireEntitlement(ctx.tenantId, 'hr')
  const periods = await prisma.payrollPeriod.findMany({
    where: { tenantId: ctx.tenantId },
    orderBy: [{ year: 'desc' }, { month: 'desc' }],
    include: {
      payslips: { include: { employee: { select: { code: true, name: true, position: true } } } },
    },
    take: 24,
  })
  return ok({ items: periods })
})

const createSchema = z.object({ year: z.number().int().min(2000).max(2100), month: z.number().int().min(1).max(12) })

/** Generate payslips (idempotent per bulan). */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'hr.manage')
  await requireEntitlement(ctx.tenantId, 'hr')
  const body = await parseBody(req, createSchema)
  const period = await prisma.$transaction(async (tx) => generatePayroll(tx, ctx, body.year, body.month))
  await audit(ctx, 'GENERATE', 'PayrollPeriod', period.id, { year: body.year, month: body.month })
  return ok(period, 201)
})

const postSchema = z.object({ periodId: z.string(), paymentAccountId: z.string() })

/** Posting payroll → jurnal gaji. */
export const PUT = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'hr.manage')
  await requireEntitlement(ctx.tenantId, 'hr')
  const body = await parseBody(req, postSchema)
  const posted = await prisma.$transaction(async (tx) => postPayroll(tx, ctx, body.periodId, body.paymentAccountId))
  await audit(ctx, 'POST', 'PayrollPeriod', posted.id, { totalNet: String(posted.totalNet) })
  return ok(posted)
})
