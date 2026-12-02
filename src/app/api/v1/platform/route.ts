import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { ok, parseBody, audit, fail, renderError } from '@/server/api'
import { prisma } from '@/server/db'
import { confirmPlatformPayment } from '@/server/services/billing-service'
import { getPlatformAdminSession, revokeTenantUserSessions } from '@/server/auth/session'

function platform(handler: (req: NextRequest, admin: { id: string; email: string }) => Promise<NextResponse>) {
  return async (req: NextRequest) => {
    try {
      const admin = await getPlatformAdminSession()
      if (!admin) return fail('FORBIDDEN', 'Platform admin only', 403)
      return await handler(req, admin)
    } catch (e) {
      return renderError(e)
    }
  }
}

/** Konsol platform: daftar tenant + subscription + usage + invoice tertunda. */
export const GET = platform(async () => {
  const tenants = await prisma.tenant.findMany({
    orderBy: { createdAt: 'desc' },
    include: {
      _count: { select: { users: true, branches: true, aiUsageRecords: true } },
      subscriptions: { orderBy: { startedAt: 'desc' }, take: 1, include: { plan: { select: { code: true, name: true } } } },
    },
  })
  const pendingInvoices = await prisma.platformInvoice.findMany({
    where: { status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
    include: { tenant: { select: { name: true, slug: true } }, plan: { select: { code: true, name: true, priceMonthly: true } } },
  })
  return ok({
    tenants: tenants.map((t) => ({
      id: t.id, name: t.name, slug: t.slug, status: t.status, createdAt: t.createdAt,
      users: t._count.users, branches: t._count.branches, aiCalls: t._count.aiUsageRecords,
      subscription: t.subscriptions[0] ? { plan: t.subscriptions[0].plan.code, status: t.subscriptions[0].status, currentPeriodEnd: t.subscriptions[0].currentPeriodEnd } : null,
    })),
    pendingInvoices,
  })
})

const statusSchema = z.object({ tenantId: z.string(), status: z.enum(['ACTIVE', 'SUSPENDED']) })

/** Suspend/aktifkan tenant (mempengaruhi login semua anggota). */
export const PUT = platform(async (req, admin) => {
  const body = await parseBody(req, statusSchema)
  const tenant = await prisma.tenant.findUnique({ where: { id: body.tenantId } })
  if (!tenant) return fail('NOT_FOUND', 'Tenant not found', 404)
  await prisma.tenant.update({ where: { id: tenant.id }, data: { status: body.status } })
  if (body.status === 'SUSPENDED') {
    const memberships = await prisma.tenantUser.findMany({ where: { tenantId: tenant.id }, select: { userId: true } })
    for (const m of memberships) await revokeTenantUserSessions(m.userId, tenant.id)
  }
  await audit(null, 'PLATFORM_' + body.status, 'Tenant', tenant.id, { by: admin.email })
  return ok({ updated: true, status: body.status })
})

const confirmSchema = z.object({ invoiceId: z.string() })

/** Konfirmasi pembayaran invoice platform (provider MANUAL — abstraction). */
export const POST = platform(async (req, admin) => {
  const body = await parseBody(req, confirmSchema)
  const result = await confirmPlatformPayment(body.invoiceId)
  await audit(null, 'PLATFORM_PAYMENT_CONFIRMED', 'PlatformInvoice', body.invoiceId, { by: admin.email, plan: result.plan })
  return ok(result)
})
