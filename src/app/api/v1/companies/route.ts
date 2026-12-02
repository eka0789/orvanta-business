import { z } from 'zod'
import { withTenant, ok, fail, parseBody, audit } from '@/server/api'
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

const updateSchema = z.object({
  id: z.string().optional(),
  legalName: z.string().min(2).max(200),
  brandName: z.string().max(200).optional().nullable(),
  taxId: z.string().max(60).optional().nullable(),
  address: z.string().max(300).optional().nullable(),
  city: z.string().max(100).optional().nullable(),
  province: z.string().max(100).optional().nullable(),
  country: z.string().max(100).optional().nullable(),
  phone: z.string().max(40).optional().nullable(),
  email: z.string().email().optional().nullable().or(z.literal('')),
  taxRatePercent: z.coerce.number().min(0).max(100).optional(),
})

export const PATCH = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'settings.manage')
  const body = await parseBody(req, updateSchema)
  const target = body.id
    ? await prisma.company.findFirst({ where: { id: body.id, tenantId: ctx.tenantId } })
    : await prisma.company.findFirst({ where: { tenantId: ctx.tenantId }, orderBy: { id: 'asc' } })
  if (!target) return fail('NOT_FOUND', 'Company profile not found', 404)

  const updated = await prisma.company.update({
    where: { id: target.id },
    data: {
      legalName: body.legalName,
      brandName: body.brandName ?? null,
      taxId: body.taxId ?? null,
      address: body.address ?? null,
      city: body.city ?? null,
      province: body.province ?? null,
      country: body.country ?? target.country,
      phone: body.phone ?? null,
      email: body.email ? body.email : null,
      ...(body.taxRatePercent !== undefined ? { taxRatePercent: body.taxRatePercent } : {}),
    },
  })
  await audit(ctx, 'UPDATE', 'Company', updated.id, { legalName: updated.legalName })
  return ok(updated)
})
