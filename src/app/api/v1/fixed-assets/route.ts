import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { runDepreciation } from '@/server/services/hr-service'

const listQuery = z.object({ status: z.enum(['ACTIVE', 'DISPOSED']).optional() })

export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.view')
  const q = parseQuery(req, listQuery)
  const [assets, runs] = await Promise.all([
    prisma.fixedAsset.findMany({
      where: { tenantId: ctx.tenantId, ...(q.status ? { status: q.status } : {}) },
      orderBy: { code: 'asc' },
    }),
    prisma.depreciationRun.findMany({ where: { tenantId: ctx.tenantId }, orderBy: [{ year: 'desc' }, { month: 'desc' }], take: 24 }),
  ])
  return ok({ assets, runs })
})

const createSchema = z.object({
  code: z.string().min(2).max(30),
  name: z.string().min(2).max(150),
  category: z.string().optional().nullable(),
  acquisitionDate: z.string(),
  cost: z.number().positive(),
  salvageValue: z.number().nonnegative().default(0),
  usefulLifeMonths: z.number().int().min(1).max(600),
})

export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.journal.create')
  const body = await parseBody(req, createSchema)
  const exists = await prisma.fixedAsset.findUnique({ where: { tenantId_code: { tenantId: ctx.tenantId, code: body.code } } })
  if (exists) return ok({ error: 'CODE_EXISTS' }, 409)
  const asset = await prisma.fixedAsset.create({
    data: { tenantId: ctx.tenantId, ...body, acquisitionDate: new Date(body.acquisitionDate), createdBy: ctx.userId },
  })
  await audit(ctx, 'CREATE', 'FixedAsset', asset.id, { code: asset.code, cost: body.cost })
  return ok(asset, 201)
})

const depSchema = z.object({ year: z.number().int().min(2000).max(2100), month: z.number().int().min(1).max(12) })

/** Jalankan depresiasi bulanan (idempotent per bulan, jurnal otomatis). */
export const PUT = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.journal.post')
  const body = await parseBody(req, depSchema)
  const run = await prisma.$transaction(async (tx) => runDepreciation(tx, ctx, body.year, body.month))
  await audit(ctx, 'POST', 'DepreciationRun', run.id, { year: body.year, month: body.month, total: String(run.totalAmount) })
  return ok(run, 201)
})
