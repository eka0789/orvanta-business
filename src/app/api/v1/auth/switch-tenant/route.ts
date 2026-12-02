import { NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import { z } from 'zod'
import { withTenant, ok, fail, parseBody, audit } from '@/server/api'
import { createSession, revokeSession, setSessionCookie } from '@/server/auth/session'
import { prisma } from '@/server/db'

const switchSchema = z.object({
  tenantId: z.string().min(1),
})

/** Ganti tenant aktif untuk user yang tergabung di lebih dari 1 tenant. */
export const POST = withTenant(async (req: NextRequest, ctx) => {
  const { tenantId } = await parseBody(req, switchSchema)
  if (tenantId === ctx.tenantId) {
    return ok({ switched: false, tenantId: ctx.tenantId })
  }

  const membership = await prisma.tenantUser.findFirst({
    where: {
      userId: ctx.userId,
      tenantId,
      isActive: true,
      tenant: { status: { notIn: ['SUSPENDED', 'CANCELLED'] } },
    },
    include: { tenant: true },
  })
  if (!membership) {
    return fail('FORBIDDEN', 'Anda tidak memiliki akses aktif ke tenant tujuan', 403)
  }

  const store = await cookies()
  const oldToken = store.get('businessos_session')?.value
  const newToken = await createSession(
    { uid: ctx.userId, tid: membership.tenantId, tuid: membership.id },
    {
      ip: req.headers.get('x-forwarded-for') ?? 'local',
      device: req.headers.get('user-agent') ?? undefined,
    },
  )
  await setSessionCookie(newToken)
  if (oldToken) await revokeSession(oldToken)

  await audit(ctx, 'SWITCH_TENANT', 'Tenant', membership.tenantId, {
    fromTenantId: ctx.tenantId,
    toTenantId: membership.tenantId,
  })

  return ok({
    switched: true,
    tenant: { id: membership.tenant.id, name: membership.tenant.name, slug: membership.tenant.slug },
  })
})
