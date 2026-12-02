import { NextRequest } from 'next/server'
import { z } from 'zod'
import { assertTrustedOrigin, ok, parseBody, rateLimitDistributed, audit, renderError } from '@/server/api'
import { createSession, setSessionCookie } from '@/server/auth/session'
import { provisionNewTenant } from '@/server/services/tenant-provisioning'

const registerSchema = z.object({
  companyName: z.string().min(2).max(150),
  slug: z.string().max(48).optional(),
  ownerName: z.string().min(2).max(120),
  email: z.string().email(),
  password: z.string().min(8).max(72),
  valuationMethod: z.enum(['WAC', 'FIFO']).default('WAC'),
  phone: z.string().max(40).optional(),
  city: z.string().max(100).optional(),
})

export const POST = async (req: NextRequest) => {
  try {
    assertTrustedOrigin(req)
    const ip = req.headers.get('x-forwarded-for') ?? 'local'
    await rateLimitDistributed(`register:${ip}`, 10, 60_000)

    const body = await parseBody(req, registerSchema)
    const { user, tenant, membership } = await provisionNewTenant(body)

    const token = await createSession(
      { uid: user.id, tid: tenant.id, tuid: membership.id },
      { ip, device: req.headers.get('user-agent') ?? undefined },
    )
    await setSessionCookie(token)

    await audit(
      {
        tenantId: tenant.id,
        tenantName: tenant.name,
        userId: user.id,
        tenantUserId: membership.id,
        name: user.name,
        email: user.email,
        roleCodes: ['OWNER'],
        roleNames: ['Company Owner'],
        permissions: new Set(),
        branchIds: null,
      },
      'REGISTER',
      'Tenant',
      tenant.id,
      { slug: tenant.slug },
    )

    return ok(
      {
        user: { id: user.id, name: user.name, email: user.email },
        tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug, status: tenant.status },
      },
      201,
    )
  } catch (e) {
    return renderError(e)
  }
}
