import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { ZodError, ZodSchema } from 'zod'
import { BusinessError } from '@/server/errors'
import { getTenantContext, type TenantContext } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { checkRateLimit, checkRateLimitDistributed } from '@/server/rate-limit'
import { logError } from '@/server/logger'

export function ok<T>(data: T, status = 200) {
  return NextResponse.json({ ok: true, data }, { status })
}

export function fail(code: string, message: string, status: number, details?: unknown) {
  const res = NextResponse.json({ ok: false, error: { code, message, details } }, { status })
  if (status === 429 && details && typeof details === 'object' && 'retryAfterSec' in details) {
    const sec = Number((details as { retryAfterSec?: unknown }).retryAfterSec)
    if (Number.isFinite(sec) && sec > 0) res.headers.set('Retry-After', String(sec))
  }
  return res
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

/** Defense-in-depth CSRF check: validates Origin host on mutating browser requests. */
export function assertTrustedOrigin(req: NextRequest): void {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) return
  const origin = req.headers.get('origin')
  if (!origin) return

  let originHost: string
  try {
    originHost = new URL(origin).host.toLowerCase()
  } catch {
    throw new BusinessError('FORBIDDEN', 'Invalid Origin header')
  }

  const allowedHosts = new Set<string>()
  const forwardedHost = req.headers.get('x-forwarded-host')
  const hostHeader = req.headers.get('host')
  if (forwardedHost) allowedHosts.add(forwardedHost.split(',')[0].trim().toLowerCase())
  if (hostHeader) allowedHosts.add(hostHeader.toLowerCase())
  if (req.nextUrl?.host) allowedHosts.add(req.nextUrl.host.toLowerCase())
  const appUrl = process.env.APP_URL?.trim()
  if (appUrl) {
    try {
      allowedHosts.add(new URL(appUrl).host.toLowerCase())
    } catch {
      // ignore invalid APP_URL
    }
  }

  if (allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
    throw new BusinessError('FORBIDDEN', 'Cross-origin request blocked')
  }
}

/** Authenticated+tenant-scoped route wrapper with Request-ID + structured error logging. */
export function withTenant(
  handler: (req: NextRequest, ctx: TenantContext, params: Record<string, string>) => Promise<NextResponse>,
) {
  return async (req: NextRequest, route: { params: Promise<Record<string, string>> }) => {
    const requestId = req.headers.get('x-request-id') ?? randomUUID()
    let auth: TenantContext | null = null
    try {
      assertTrustedOrigin(req)
      auth = await getTenantContext()
      if (!auth) {
        const res = fail('UNAUTHORIZED', 'Authentication required', 401)
        res.headers.set('X-Request-Id', requestId)
        return res
      }
      const params = await route.params
      const res = await handler(req, auth, params)
      res.headers.set('X-Request-Id', requestId)
      return res
    } catch (e) {
      const res = renderError(e, {
        requestId,
        tenantId: auth?.tenantId,
        userId: auth?.userId,
        path: req.nextUrl?.pathname,
        method: req.method,
      })
      res.headers.set('X-Request-Id', requestId)
      return res
    }
  }
}

export function renderError(e: unknown, logCtx?: { requestId?: string; tenantId?: string; userId?: string; path?: string; method?: string }) {
  if (e instanceof BusinessError) return fail(e.code, e.message, statusFor(e.code), e.details)
  if (e instanceof ZodError) {
    return fail('VALIDATION_ERROR', 'Validation failed', 422, e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })))
  }
  logError('Unhandled API error', e, logCtx)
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

export function rateLimit(identifier: string, limit: number, windowMs: number) {
  const res = checkRateLimit(identifier, limit, windowMs)
  if (!res.allowed) {
    throw new BusinessError('RATE_LIMITED', 'Too many requests, slow down', { retryAfterSec: res.retryAfterSec })
  }
}

export async function rateLimitDistributed(identifier: string, limit: number, windowMs: number) {
  const res = await checkRateLimitDistributed(identifier, limit, windowMs)
  if (!res.allowed) {
    throw new BusinessError('RATE_LIMITED', 'Too many requests, slow down', { retryAfterSec: res.retryAfterSec })
  }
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
