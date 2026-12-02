import { SignJWT, jwtVerify } from 'jose'
import { cookies } from 'next/headers'
import { createHash, randomBytes } from 'crypto'
import { prisma } from '@/server/db'
import { ALL_PERMISSIONS, type PermissionKey } from '@/server/domain/rbac'

export { requirePermission, requireAnyPermission } from './permissions'

const COOKIE_NAME = 'businessos_session'
const SESSION_TTL_HOURS = 8
const SESSION_AUDIENCE = 'businessos:session'
const MFA_AUDIENCE = 'businessos:mfa'

/**
 * Lazy JWT secret resolver.
 * Never evaluates at module load so `next build` doesn't crash without runtime env,
 * while failing fast at runtime if `AUTH_SECRET` is missing in production.
 */
export function getJwtSecret(): Uint8Array {
  const raw = process.env.AUTH_SECRET?.trim()
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('AUTH_SECRET environment variable must be set in production')
    }
    return new TextEncoder().encode('dev-secret-change-me')
  }
  return new TextEncoder().encode(raw)
}

export interface SessionPayload {
  uid: string         // User.id
  tid?: string | null // Tenant.id (null for platform admin without tenant)
  tuid?: string | null // TenantUser.id
}

export interface TenantContext {
  tenantId: string
  tenantName: string
  userId: string
  tenantUserId: string
  name: string
  email: string
  roleCodes: string[]
  roleNames: string[]
  permissions: Set<PermissionKey>
  branchIds: string[] | null // null = all branches
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export async function createSession(payload: SessionPayload, meta?: { ip?: string; device?: string }): Promise<string> {
  const jwtBody: Record<string, unknown> = {
    uid: payload.uid,
    kind: 'session',
    jti: randomBytes(12).toString('hex'),
  }
  if (payload.tid) jwtBody.tid = payload.tid
  if (payload.tuid) jwtBody.tuid = payload.tuid

  const token = await new SignJWT(jwtBody)
    .setProtectedHeader({ alg: 'HS256' })
    .setAudience(SESSION_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_HOURS}h`)
    .sign(getJwtSecret())

  await prisma.userSession.create({
    data: {
      userId: payload.uid,
      tenantId: payload.tid ?? null,
      tokenHash: hashToken(token),
      ip: meta?.ip,
      device: meta?.device,
      expiresAt: new Date(Date.now() + SESSION_TTL_HOURS * 3600_000),
    },
  })
  return token
}

export async function createMfaChallenge(userId: string, tenantId?: string): Promise<string> {
  const jwtBody: Record<string, unknown> = {
    uid: userId,
    kind: 'mfa',
    jti: randomBytes(8).toString('hex'),
  }
  if (tenantId) jwtBody.tid = tenantId
  return new SignJWT(jwtBody)
    .setProtectedHeader({ alg: 'HS256' })
    .setAudience(MFA_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(getJwtSecret())
}

export async function verifyMfaChallenge(token: string): Promise<{ uid: string; tid?: string }> {
  const { payload } = await jwtVerify(token, getJwtSecret(), {
    audience: MFA_AUDIENCE,
    algorithms: ['HS256'],
  })
  if (payload.kind !== 'mfa' || typeof payload.uid !== 'string' || !payload.uid) {
    throw new Error('Invalid MFA challenge token')
  }
  return {
    uid: payload.uid,
    tid: typeof payload.tid === 'string' && payload.tid ? payload.tid : undefined,
  }
}

export async function setSessionCookie(token: string) {
  const store = await cookies()
  store.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_HOURS * 3600,
  })
}

export async function clearSessionCookie() {
  const store = await cookies()
  store.set(COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  })
}

/** Verify JWT + session row (audience, kind, revocation & expiry enforced server-side). */
async function verifySessionRow() {
  const store = await cookies()
  const token = store.get(COOKIE_NAME)?.value
  if (!token) return null
  try {
    const { payload } = await jwtVerify(token, getJwtSecret(), {
      audience: SESSION_AUDIENCE,
      algorithms: ['HS256'],
    })
    if (payload.kind !== 'session') return null
    const row = await prisma.userSession.findUnique({ where: { tokenHash: hashToken(token) } })
    if (!row || row.revokedAt || row.expiresAt < new Date()) return null
    return {
      uid: payload.uid as string,
      tid: payload.tid as string | undefined,
      tuid: payload.tuid as string | undefined,
      token,
      row,
    }
  } catch {
    return null
  }
}

async function readToken(): Promise<{ uid: string; tid: string; tuid: string } | null> {
  const verified = await verifySessionRow()
  if (!verified || !verified.tid || !verified.tuid) return null
  return { uid: verified.uid, tid: verified.tid, tuid: verified.tuid }
}

/** Verify platform admin session against DB `userSession` (no MFA challenge reuse, no revoked sessions). */
export async function getPlatformAdminSession(): Promise<{ id: string; name: string; email: string } | null> {
  const verified = await verifySessionRow()
  if (!verified) return null
  const user = await prisma.user.findUnique({ where: { id: verified.uid } })
  if (!user || !user.isPlatformAdmin || !user.isActive) return null
  return { id: user.id, name: user.name, email: user.email }
}

/** Resolve full tenant context from session — never trusts frontend input. */
export async function getTenantContext(): Promise<TenantContext | null> {
  const s = await readToken()
  if (!s) return null

  const membership = await prisma.tenantUser.findUnique({
    where: { id: s.tuid },
    include: {
      user: true,
      tenant: true,
      roles: { include: { role: { include: { permissions: true } } } },
    },
  })
  if (
    !membership ||
    !membership.isActive ||
    !membership.user.isActive ||
    membership.tenant.status === 'SUSPENDED' ||
    membership.tenant.status === 'CANCELLED'
  ) {
    return null
  }
  if (membership.tenantId !== s.tid || membership.userId !== s.uid) return null

  const perms = new Set<PermissionKey>()
  for (const ur of membership.roles) {
    for (const p of ur.role.permissions) {
      if ((ALL_PERMISSIONS as readonly string[]).includes(p.permissionKey)) {
        perms.add(p.permissionKey as PermissionKey)
      }
    }
  }

  let branchIds: string[] | null = null
  try {
    const parsed = JSON.parse(membership.branchIdsJson)
    if (Array.isArray(parsed) && parsed.length > 0) branchIds = parsed
  } catch { /* default all */ }

  return {
    tenantId: membership.tenantId,
    tenantName: membership.tenant.name,
    userId: membership.userId,
    tenantUserId: membership.id,
    name: membership.user.name,
    email: membership.user.email,
    roleCodes: membership.roles.map((r) => r.role.code),
    roleNames: membership.roles.map((r) => r.role.name),
    permissions: perms,
    branchIds,
  }
}

export async function revokeSession(token: string) {
  await prisma.userSession.updateMany({
    where: { tokenHash: hashToken(token), revokedAt: null },
    data: { revokedAt: new Date() },
  })
}

export async function revokeTenantUserSessions(userId: string, tenantId: string) {
  await prisma.userSession.updateMany({
    where: { userId, tenantId, revokedAt: null },
    data: { revokedAt: new Date() },
  })
}

export async function revokeAllUserSessions(userId: string, exceptToken?: string) {
  await prisma.userSession.updateMany({
    where: {
      userId,
      revokedAt: null,
      ...(exceptToken ? { tokenHash: { not: hashToken(exceptToken) } } : {}),
    },
    data: { revokedAt: new Date() },
  })
}
