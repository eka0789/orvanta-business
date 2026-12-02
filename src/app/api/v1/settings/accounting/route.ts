import { z } from 'zod'
import { withTenant, ok, fail, parseBody, audit } from '@/server/api'
import { requireAnyPermission, requirePermission } from '@/server/auth/session'
import { ACCOUNT_MAPPING_KEYS, ACCOUNT_TYPES } from '@/server/domain/enums'
import { prisma } from '@/server/db'

/** Daftar COA + AccountMapping untuk pengaturan akuntansi tenant. */
export const GET = withTenant(async (_req, ctx) => {
  requireAnyPermission(ctx, ['finance.view', 'settings.view'])
  const [accounts, mappings] = await Promise.all([
    prisma.account.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: { code: 'asc' },
    }),
    prisma.accountMapping.findMany({
      where: { tenantId: ctx.tenantId },
      include: { account: { select: { id: true, code: true, name: true, type: true } } },
      orderBy: { key: 'asc' },
    }),
  ])
  return ok({ accounts, mappings, availableKeys: ACCOUNT_MAPPING_KEYS })
})

const createAccountSchema = z.object({
  code: z.string().min(2).max(30),
  name: z.string().min(2).max(150),
  type: z.enum(ACCOUNT_TYPES),
  subtype: z.string().max(40).optional().nullable(),
  isPostable: z.boolean().default(true),
})

export const POST = withTenant(async (req, ctx) => {
  requireAnyPermission(ctx, ['settings.manage', 'finance.journal.post'])
  const body = await parseBody(req, createAccountSchema)
  const exists = await prisma.account.findUnique({
    where: { tenantId_code: { tenantId: ctx.tenantId, code: body.code } },
  })
  if (exists) return fail('CONFLICT', 'Kode akun sudah ada', 409)
  const account = await prisma.account.create({
    data: {
      tenantId: ctx.tenantId,
      code: body.code,
      name: body.name,
      type: body.type,
      subtype: body.subtype ?? null,
      isPostable: body.isPostable,
    },
  })
  await audit(ctx, 'CREATE', 'Account', account.id, { code: account.code, type: account.type })
  return ok(account, 201)
})

const mappingSchema = z.object({
  key: z.enum(ACCOUNT_MAPPING_KEYS),
  accountId: z.string().min(1),
})

export const PUT = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'settings.manage')
  const body = await parseBody(req, mappingSchema)
  const account = await prisma.account.findFirst({
    where: { id: body.accountId, tenantId: ctx.tenantId, isActive: true, isPostable: true },
  })
  if (!account) return fail('NOT_FOUND', 'Akun COA tidak ditemukan atau tidak postable', 404)

  const mapping = await prisma.accountMapping.upsert({
    where: { tenantId_key: { tenantId: ctx.tenantId, key: body.key } },
    create: { tenantId: ctx.tenantId, key: body.key, accountId: account.id },
    update: { accountId: account.id },
    include: { account: { select: { id: true, code: true, name: true, type: true } } },
  })
  await audit(ctx, 'UPSERT', 'AccountMapping', mapping.id, { key: body.key, accountCode: account.code })
  return ok(mapping)
})
