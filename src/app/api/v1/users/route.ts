import { z } from 'zod'
import bcrypt from 'bcryptjs'
import { withTenant, ok, fail, parseBody, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { revokeTenantUserSessions } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { requireWithinPlanLimits } from '@/server/auth/entitlement'

/** Daftar anggota tenant + role-nya (admin). */
export const GET = withTenant(async (_req, ctx) => {
  requirePermission(ctx, 'users.manage')
  const memberships = await prisma.tenantUser.findMany({
    where: { tenantId: ctx.tenantId },
    include: {
      user: { select: { id: true, email: true, name: true, isActive: true, lastLoginAt: true } },
      roles: { include: { role: { select: { code: true, name: true } } } },
    },
    orderBy: { id: 'asc' },
  })
  const roles = await prisma.role.findMany({
    where: { tenantId: ctx.tenantId },
    orderBy: { code: 'asc' },
    select: { id: true, code: true, name: true, isSystem: true, _count: { select: { users: true } } },
  })
  return ok({
    members: memberships.map((m) => ({
      id: m.id,
      email: m.user.email,
      name: m.user.name,
      isActive: m.isActive,
      lastLoginAt: m.user.lastLoginAt,
      roles: m.roles.map((r) => ({ code: r.role.code, name: r.role.name })),
    })),
    roles,
  })
})

const inviteSchema = z.object({
  email: z.string().email(),
  name: z.string().min(2).max(100),
  password: z.string().min(8).max(72),
  roleCode: z.string(),
})

/** Tambah anggota tenant (invite dengan password awal dari admin). */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'users.manage')
  await requireWithinPlanLimits(ctx.tenantId, 'user')
  const body = await parseBody(req, inviteSchema)
  const role = await prisma.role.findFirst({ where: { tenantId: ctx.tenantId, code: body.roleCode } })
  if (!role) return fail('NOT_FOUND', 'Role not found', 404)
  const existing = await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } })
  if (existing) {
    const alreadyMember = await prisma.tenantUser.findFirst({
      where: { tenantId: ctx.tenantId, userId: existing.id },
    })
    if (alreadyMember) return fail('CONFLICT', 'User is already a member of this tenant', 409)
    // user global sudah ada (mis. dari tenant lain) → tambahkan membership saja
    const membership = await prisma.tenantUser.create({ data: { tenantId: ctx.tenantId, userId: existing.id } })
    await prisma.userRole.create({ data: { userId: membership.id, roleId: role.id, tenantId: ctx.tenantId } })
    await audit(ctx, 'INVITE', 'TenantUser', membership.id, { email: body.email, role: body.roleCode })
    return ok({ id: membership.id, email: body.email }, 201)
  }
  const passwordHash = await bcrypt.hash(body.password, 10)
  const user = await prisma.user.create({ data: { email: body.email.toLowerCase(), name: body.name, passwordHash } })
  const membership = await prisma.tenantUser.create({ data: { tenantId: ctx.tenantId, userId: user.id } })
  await prisma.userRole.create({ data: { userId: membership.id, roleId: role.id, tenantId: ctx.tenantId } })
  await audit(ctx, 'INVITE', 'TenantUser', membership.id, { email: body.email, role: body.roleCode })
  return ok({ id: membership.id, email: user.email }, 201)
})

const patchSchema = z.object({
  membershipId: z.string(),
  isActive: z.boolean().optional(),
  roleCode: z.string().optional(),
})

/** Aktifkan/nonaktifkan anggota (tenant-scoped), atau ganti role. */
export const PATCH = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'users.manage')
  const body = await parseBody(req, patchSchema)
  const membership = await prisma.tenantUser.findFirst({
    where: { id: body.membershipId, tenantId: ctx.tenantId },
    include: { user: true },
  })
  if (!membership) return fail('NOT_FOUND', 'Membership not found', 404)

  if (body.isActive !== undefined) {
    await prisma.tenantUser.update({ where: { id: membership.id }, data: { isActive: body.isActive } })
    if (!body.isActive) {
      // revoke sesi aktif user hanya untuk tenant ini (tidak mengganggu tenant lain)
      await revokeTenantUserSessions(membership.userId, ctx.tenantId)
    }
  }
  if (body.roleCode) {
    const role = await prisma.role.findFirst({ where: { tenantId: ctx.tenantId, code: body.roleCode } })
    if (!role) return fail('NOT_FOUND', 'Role not found', 404)
    await prisma.userRole.deleteMany({ where: { userId: membership.id, tenantId: ctx.tenantId } })
    await prisma.userRole.create({ data: { userId: membership.id, roleId: role.id, tenantId: ctx.tenantId } })
  }
  await audit(ctx, 'UPDATE', 'TenantUser', membership.id, { isActive: body.isActive, role: body.roleCode })
  return ok({ updated: true })
})
