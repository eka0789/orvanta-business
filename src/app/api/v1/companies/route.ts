import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'

/** Daftar perusahaan tenant (multi-company, FR-002/003). Perusahaan pertama = primary. */
export const GET = withTenant(async (_req, ctx) => {
  requirePermission(ctx, 'settings.view')
  const companies = await prisma.company.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { id: 'asc' } })
  return ok({ items: companies, primaryId: companies[0]?.id ?? null })
})

const createSchema = z.object({
  legalName: z.string().min(2).max(200),
  brandName: z.string().optional().nullable(),
  taxId: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  city: z.string().optional().nullable(),
  province: z.string().optional().nullable(),
  phone: z.string().optional().nullable(),
  email: z.string().email().optional().nullable(),
})

export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'settings.manage')
  const body = await parseBody(req, createSchema)
  const count = await prisma.company.count({ where: { tenantId: ctx.tenantId } })
  const company = await prisma.company.create({
    data: { ...body, tenantId: ctx.tenantId, taxRatePercent: 11 },
  })
  await audit(ctx, 'CREATE', 'Company', company.id, { name: company.legalName, index: count })
  return ok(company, 201)
})
