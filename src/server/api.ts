import { NextRequest, NextResponse } from 'next/server'
import { ZodError, ZodSchema } from 'zod'
import { BusinessError } from '@/server/errors'
import { getTenantContext, type TenantContext } from '@/server/auth/session'
import { prisma } from '@/server/db'

export function ok<T>(data: T, status = 200) {
  return NextResponse.json({ ok: true, data }, { status })
}

export function fail(code: string, message: string, status: number, details?: unknown) {
  return NextResponse.json({ ok: false, error: { code, message, details } }, { status })
}

function statusFor(code: string): number {
  switch (code) {
    case 'UNAUTHORIZED': return 401
    case 'FORBIDDEN':
    case 'ENTITLEMENT_REQUIRED':
    case 'PLAN_LIMIT': return 403
    case 'NOT_FOUND': return 404
    case 'CONFLICT': return 409
    case 'VALIDATION_ERROR':
    case 'BUSINESS_RULE':
    case 'CREDIT_LIMIT_EXCEEDED': return 422
    case 'RATE_LIMITED':
    case 'AI_QUOTA_EXCEEDED': return 429
    case 'INTERNAL': return 500
    default: return 400
  }
}

/** Authenticated+tenant-scoped route wrapper. Handler receives resolved ctx. */
export function withTenant(
  handler: (req: NextRequest, ctx: TenantContext, params: Record<string, string>) => Promise<NextResponse>,
) {
  return async (req: NextRequest, route: { params: Promise<Record<string, string>> }) => {
    try {
      const auth = await getTenantContext()
      if (!auth) return fail('UNAUTHORIZED', 'Authentication required', 401)
      const params = await route.params
      return await handler(req, auth, params)
    } catch (e) {
      return renderError(e)
    }
  }
}

export function renderError(e: unknown) {
  if (e instanceof BusinessError) return fail(e.code, e.message, statusFor(e.code), e.details)
  if (e instanceof ZodError) {
    return fail('VALIDATION_ERROR', 'Validation failed', 422, e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })))
  }
  console.error('[api] internal error:', e)
  return fail('INTERNAL', 'Internal server error', 500)
}

/** Validate JSON body with Zod; raises ZodError handled by wrapper. */
export async function parseBody<T>(req: NextRequest, schema: ZodSchema<T>): Promise<T> {
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    throw new BusinessError('VALIDATION_ERROR', 'Invalid JSON body')
  }
  return schema.parse(raw)
}

export function parseQuery<T>(req: NextRequest, schema: ZodSchema<T>): T {
  const url = new URL(req.url)
  const obj: Record<string, string> = {}
  url.searchParams.forEach((v, k) => { obj[k] = v })
  return schema.parse(obj)
}

/** Idempotency support for transactional POSTs (cleans PROCESSING lock on failure & checks endpoint). */
export async function withIdempotency<T>(
  ctx: TenantContext,
  req: NextRequest,
  endpoint: string,
  fn: () => Promise<T>,
): Promise<{ result: T; replayed: boolean }> {
  const key = req.headers.get('Idempotency-Key')
  if (!key) return { result: await fn(), replayed: false }

  const existing = await prisma.idempotencyKey.findUnique({
    where: { tenantId_key: { tenantId: ctx.tenantId, key } },
  })
  if (existing) {
    if (existing.endpoint !== endpoint) {
      throw new BusinessError('CONFLICT', 'Idempotency-Key already used for a different endpoint')
    }
    if (existing.status === 'DONE') {
      return { result: JSON.parse(existing.responseJson ?? 'null') as T, replayed: true }
    }
    if (existing.status === 'PROCESSING') {
      throw new BusinessError('CONFLICT', 'Request with this Idempotency-Key is still processing')
    }
  }
  try {
    await prisma.idempotencyKey.create({
      data: { tenantId: ctx.tenantId, key, endpoint, status: 'PROCESSING' },
    })
  } catch {
    throw new BusinessError('CONFLICT', 'Duplicate Idempotency-Key')
  }
  try {
    const result = await fn()
    await prisma.idempotencyKey.update({
      where: { tenantId_key: { tenantId: ctx.tenantId, key } },
      data: { status: 'DONE', responseJson: JSON.stringify(result) },
    })
    return { result, replayed: false }
  } catch (err) {
    await prisma.idempotencyKey.deleteMany({
      where: { tenantId: ctx.tenantId, key, status: 'PROCESSING' },
    })
    throw err
  }
}

// ── in-memory rate limiter with periodic expired-bucket cleanup ──
const buckets = new Map<string, { count: number; resetAt: number }>()
let lastCleanupAt = Date.now()

export function rateLimit(identifier: string, limit: number, windowMs: number) {
  const now = Date.now()
  if (buckets.size > 500 || now - lastCleanupAt > 60_000) {
    lastCleanupAt = now
    for (const [k, v] of buckets) {
      if (v.resetAt < now) buckets.delete(k)
    }
  }
  const b = buckets.get(identifier)
  if (!b || b.resetAt < now) {
    buckets.set(identifier, { count: 1, resetAt: now + windowMs })
    return
  }
  b.count += 1
  if (b.count > limit) throw new BusinessError('RATE_LIMITED', 'Too many requests, slow down')
}

export async function audit(ctx: TenantContext | null, action: string, entity?: string, entityId?: string, diff?: unknown) {
  await prisma.auditLog.create({
    data: {
      tenantId: ctx?.tenantId,
      userId: ctx?.userId,
      action, entity, entityId,
      diffJson: diff ? JSON.stringify(diff) : undefined,
    },
  })
}
