import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'

/** Combined master-data bootstrap for forms: categories, units, customers, suppliers, warehouses, branches, payment accounts, COA accounts. */
export const GET = withTenant(async (_req, ctx) => {
  const [categories, units, customers, suppliers, warehouses, branches, paymentAccounts, accounts] = await Promise.all([
    prisma.productCategory.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: { code: 'asc' } }),
    prisma.unit.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { code: 'asc' } }),
    prisma.customer.findMany({ where: { tenantId: ctx.tenantId, status: 'ACTIVE' }, orderBy: { name: 'asc' } }),
    prisma.supplier.findMany({ where: { tenantId: ctx.tenantId, status: 'ACTIVE' }, orderBy: { name: 'asc' } }),
    prisma.warehouse.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: { code: 'asc' }, include: { branch: { select: { name: true, code: true } } } }),
    prisma.branch.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: { code: 'asc' } }),
    prisma.paymentAccount.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: { code: 'asc' } }),
    prisma.account.findMany({ where: { tenantId: ctx.tenantId, isActive: true, isPostable: true }, orderBy: { code: 'asc' } }),
  ])
  return ok({ categories, units, customers, suppliers, warehouses, branches, paymentAccounts, accounts })
})

const customerSchema = z.object({
  kind: z.literal('customer'),
  code: z.string().min(2).max(30),
  name: z.string().min(2).max(200),
  taxId: z.string().optional().nullable(),
  email: z.string().email().optional().nullable(),
  phone: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  city: z.string().optional().nullable(),
  creditLimit: z.number().nonnegative().default(0),
  paymentTermDays: z.number().int().min(0).max(365).default(0),
})

const supplierSchema = customerSchema.omit({ creditLimit: true }).extend({ kind: z.literal('supplier') })

export const POST = withTenant(async (req, ctx) => {
  const body = await parseBody(req, z.union([customerSchema, supplierSchema]))
  if (body.kind === 'customer') {
    requirePermission(ctx, 'sales.order.create')
    const exists = await prisma.customer.findUnique({ where: { tenantId_code: { tenantId: ctx.tenantId, code: body.code } } })
    if (exists) return ok({ error: 'CODE_EXISTS' }, 409)
    const { kind, ...data } = body
    const c = await prisma.customer.create({ data: { ...data, tenantId: ctx.tenantId } })
    return ok(c, 201)
  }
  requirePermission(ctx, 'purchasing.order.create')
  const exists = await prisma.supplier.findUnique({ where: { tenantId_code: { tenantId: ctx.tenantId, code: body.code } } })
  if (exists) return ok({ error: 'CODE_EXISTS' }, 409)
  const { kind, ...data } = body
  const s = await prisma.supplier.create({ data: { ...data, tenantId: ctx.tenantId } })
  return ok(s, 201)
})
