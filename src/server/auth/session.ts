import { SignJWT, jwtVerify } from 'jose'
import { cookies } from 'next/headers'
import { createHash, randomBytes } from 'crypto'
import { prisma } from '@/server/db'
import { ALL_PERMISSIONS, type PermissionKey } from '@/server/domain/rbac'

export { requirePermission, requireAnyPermission } from './permissions'

const COOKIE_NAME = 'businessos_session'
const SESSION_TTL_HOURS = 8
const secret = new TextEncoder().encode(process.env.AUTH_SECRET || 'dev-secret-change-me')

export interface SessionPayload {
  uid: string   // User.id
  tid: string   // Tenant.id
  tuid: string  // TenantUser.id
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
  const token = await new SignJWT({ ...payload, jti: randomBytes(12).toString('hex') })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_HOURS}h`)
    .sign(secret)

  await prisma.userSession.create({
    data: {
      userId: payload.uid,
      tenantId: payload.tid,
      tokenHash: hashToken(token),
      ip: meta?.ip,
      device: meta?.device,
      expiresAt: new Date(Date.now() + SESSION_TTL_HOURS * 3600_000),
    },
  })
  return token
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
  store.set(COOKIE_NAME, '', { httpOnly: true, path: '/', maxAge: 0 })
}

/** Verify JWT + session row (revocation & expiry enforced server-side). */
async function readToken(): Promise<SessionPayload | null> {
  const store = await cookies()
  const token = store.get(COOKIE_NAME)?.value
  if (!token) return null
  try {
    const { payload } = await jwtVerify(token, secret)
    const row = await prisma.userSession.findUnique({ where: { tokenHash: hashToken(token) } })
    if (!row || row.revokedAt || row.expiresAt < new Date()) return null
    return { uid: payload.uid as string, tid: payload.tid as string, tuid: payload.tuid as string }
  } catch {
    return null
  }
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
  if (!membership || !membership.isActive || !membership.user.isActive || membership.tenant.status === 'SUSPENDED') return null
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

export async function revokeAllUserSessions(userId: string) {
  await prisma.userSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  })
}
