import { NextRequest } from 'next/server'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { withTenant, ok, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { BusinessError } from '@/server/errors'

const LEAD_STATUSES = ['NEW', 'CONTACTED', 'QUALIFIED', 'PROPOSAL', 'WON', 'LOST'] as const

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  status: z.string().optional(),
  search: z.string().optional(),
})

/** GET list — pipeline CRM. convertedCustomerId di-resolve ke nama customer. */
export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'crm.view')
  const q = parseQuery(req, listQuery)
  const where: Prisma.LeadWhereInput = {
    tenantId: ctx.tenantId,
    ...(q.status && (LEAD_STATUSES as readonly string[]).includes(q.status) ? { status: q.status } : {}),
    ...(q.search ? {
      OR: [
        { name: { contains: q.search } },
        { company: { contains: q.search } },
        { email: { contains: q.search } },
        { phone: { contains: q.search } },
      ],
    } : {}),
  }
  const [total, leads] = await Promise.all([
    prisma.lead.count({ where }),
    prisma.lead.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ])

  // Lead → Customer belum punya relation di schema: resolve nama secara manual.
  const convertedIds = [...new Set(leads.map((l) => l.convertedCustomerId).filter((v): v is string => !!v))]
  const customers = convertedIds.length > 0
    ? await prisma.customer.findMany({ where: { tenantId: ctx.tenantId, id: { in: convertedIds } }, select: { id: true, code: true, name: true } })
    : []
  const cmap = new Map(customers.map((c) => [c.id, c]))

  const items = leads.map((l) => ({
    ...l,
    convertedCustomer: l.convertedCustomerId ? cmap.get(l.convertedCustomerId) ?? null : null,
  }))
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})

const createSchema = z.object({
  name: z.string().min(1).max(200),
  company: z.string().max(200).optional().nullable(),
  email: z.string().email().optional().nullable(),
  phone: z.string().max(50).optional().nullable(),
  source: z.enum(['WEBSITE', 'REFERRAL', 'EVENT', 'OUTREACH']).optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
})

/** POST create lead (status awal NEW). */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'crm.view')
  const body = await parseBody(req, createSchema)
  const lead = await prisma.lead.create({
    data: {
      tenantId: ctx.tenantId,
      name: body.name.trim(),
      company: body.company?.trim() || null,
      email: body.email?.trim() || null,
      phone: body.phone?.trim() || null,
      source: body.source ?? null,
      notes: body.notes?.trim() || null,
      status: 'NEW',
      ownerId: ctx.userId,
    },
  })
  await audit(ctx, 'CREATE', 'Lead', lead.id, { name: lead.name })
  return ok(lead, 201)
})

const patchSchema = z.object({
  id: z.string(),
  status: z.enum(LEAD_STATUSES),
  notes: z.string().max(2000).optional(),
})

/** PATCH transisi status pipeline (WON wajib sudah dikonversi ke customer). */
export const PATCH = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'crm.view')
  const body = await parseBody(req, patchSchema)
  const lead = await prisma.lead.findFirst({ where: { id: body.id, tenantId: ctx.tenantId } })
  if (!lead) throw new BusinessError('NOT_FOUND', 'Lead tidak ditemukan')

  if (body.status === 'WON' && !lead.convertedCustomerId) {
    throw new BusinessError(
      'BUSINESS_RULE',
      'Status WON memerlukan customer: ubah lead menjadi customer terlebih dahulu lalu isi convertedCustomerId.',
    )
  }

  const updated = await prisma.lead.update({
    where: { id: lead.id },
    data: {
      status: body.status,
      ...(body.notes !== undefined ? { notes: body.notes.trim() || null } : {}),
    },
  })
  await audit(ctx, 'UPDATE', 'Lead', lead.id, { status: updated.status })
  return ok(updated)
})
