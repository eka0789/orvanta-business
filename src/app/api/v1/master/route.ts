import { z } from 'zod'
import { withTenant, ok, fail, parseBody } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'

/** Combined master-data bootstrap for forms (permission-filtered per entity). */
export const GET = withTenant(async (_req, ctx) => {
  const hasAny = (keys: readonly string[]) => keys.some((k) => ctx.permissions.has(k as never))

  const canProducts = hasAny(['products.view', 'inventory.view', 'sales.view', 'purchasing.view'])
  const canCustomers = hasAny(['sales.view', 'crm.view', 'finance.view'])
  const canSuppliers = hasAny(['purchasing.view', 'finance.view'])
  const canWarehouses = hasAny(['inventory.view', 'sales.view', 'purchasing.view', 'settings.view'])
  const canBranches = hasAny(['dashboard.view', 'settings.view', 'inventory.view', 'purchasing.view', 'sales.view'])
  const canPayAccounts = hasAny(['finance.view', 'sales.payment.create', 'purchasing.payment.create', 'hr.manage'])
  const canAccounts = hasAny(['finance.view', 'settings.view'])

  const [categories, units, customers, suppliers, warehouses, branches, paymentAccounts, accounts] = await Promise.all([
    canProducts ? prisma.productCategory.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: { code: 'asc' } }) : [],
    canProducts ? prisma.unit.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { code: 'asc' } }) : [],
    canCustomers ? prisma.customer.findMany({ where: { tenantId: ctx.tenantId, status: 'ACTIVE' }, orderBy: { name: 'asc' } }) : [],
    canSuppliers ? prisma.supplier.findMany({ where: { tenantId: ctx.tenantId, status: 'ACTIVE' }, orderBy: { name: 'asc' } }) : [],
    canWarehouses ? prisma.warehouse.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: { code: 'asc' }, include: { branch: { select: { name: true, code: true } } } }) : [],
    canBranches ? prisma.branch.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: { code: 'asc' } }) : [],
    canPayAccounts ? prisma.paymentAccount.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: { code: 'asc' } }) : [],
    canAccounts ? prisma.account.findMany({ where: { tenantId: ctx.tenantId, isActive: true, isPostable: true }, orderBy: { code: 'asc' } }) : [],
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

const supplierSchema = customerSchema.omit({ creditLimit: true, city: true }).extend({ kind: z.literal('supplier') })

export const POST = withTenant(async (req, ctx) => {
  const body = await parseBody(req, z.union([customerSchema, supplierSchema]))
  if (body.kind === 'customer') {
    requirePermission(ctx, 'sales.order.create')
    const exists = await prisma.customer.findUnique({ where: { tenantId_code: { tenantId: ctx.tenantId, code: body.code } } })
    if (exists) return fail('CONFLICT', 'Customer code already exists', 409)
    const c = await prisma.customer.create({
      data: {
        tenantId: ctx.tenantId,
        code: body.code,
        name: body.name,
        taxId: body.taxId,
        email: body.email,
        phone: body.phone,
        address: body.address,
        city: body.city,
        creditLimit: body.creditLimit,
        paymentTermDays: body.paymentTermDays,
      },
    })
    return ok(c, 201)
  }
  requirePermission(ctx, 'purchasing.order.create')
  const exists = await prisma.supplier.findUnique({ where: { tenantId_code: { tenantId: ctx.tenantId, code: body.code } } })
  if (exists) return fail('CONFLICT', 'Supplier code already exists', 409)
  const s = await prisma.supplier.create({
    data: {
      tenantId: ctx.tenantId,
      code: body.code,
      name: body.name,
      taxId: body.taxId,
      email: body.email,
      phone: body.phone,
      address: body.address,
      paymentTermDays: body.paymentTermDays,
    },
  })
  return ok(s, 201)
})
