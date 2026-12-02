import { z } from 'zod'
import { withTenant, ok, fail, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { requireEntitlement } from '@/server/auth/entitlement'

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
})

export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'hr.view')
  await requireEntitlement(ctx.tenantId, 'hr')
  const q = parseQuery(req, listQuery)
  const where = {
    tenantId: ctx.tenantId,
    ...(q.search ? { OR: [{ code: { contains: q.search } }, { name: { contains: q.search } }] } : {}),
    ...(q.status ? { status: q.status } : {}),
  }
  const [total, items] = await Promise.all([
    prisma.employee.count({ where }),
    prisma.employee.findMany({
      where, orderBy: { code: 'asc' },
      skip: (q.page - 1) * q.pageSize, take: q.pageSize,
    }),
  ])
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})

const createSchema = z.object({
  code: z.string().min(2).max(30),
  name: z.string().min(2).max(120),
  position: z.string().optional().nullable(),
  department: z.string().optional().nullable(),
  email: z.string().email().optional().nullable(),
  phone: z.string().optional().nullable(),
  hireDate: z.string(),
  baseSalary: z.number().nonnegative(),
  allowances: z.array(z.object({ name: z.string(), amount: z.number().nonnegative() })).default([]),
  deductions: z.array(z.object({ name: z.string(), amount: z.number().nonnegative() })).default([]),
})

export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'hr.manage')
  await requireEntitlement(ctx.tenantId, 'hr')
  const body = await parseBody(req, createSchema)
  const exists = await prisma.employee.findUnique({ where: { tenantId_code: { tenantId: ctx.tenantId, code: body.code } } })
  if (exists) return fail('CONFLICT', 'Employee code already exists', 409)
  const employee = await prisma.employee.create({
    data: {
      tenantId: ctx.tenantId, code: body.code, name: body.name,
      position: body.position, department: body.department, email: body.email, phone: body.phone,
      hireDate: new Date(body.hireDate), baseSalary: body.baseSalary,
      allowancesJson: JSON.stringify(body.allowances), deductionsJson: JSON.stringify(body.deductions),
    },
  })
  await audit(ctx, 'CREATE', 'Employee', employee.id, { code: employee.code })
  return ok(employee, 201)
})

const patchSchema = z.object({
  id: z.string(),
  name: z.string().min(2).optional(),
  position: z.string().nullable().optional(),
  department: z.string().nullable().optional(),
  baseSalary: z.number().nonnegative().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  allowances: z.array(z.object({ name: z.string(), amount: z.number().nonnegative() })).optional(),
  deductions: z.array(z.object({ name: z.string(), amount: z.number().nonnegative() })).optional(),
})

export const PATCH = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'hr.manage')
  await requireEntitlement(ctx.tenantId, 'hr')
  const body = await parseBody(req, patchSchema)
  const employee = await prisma.employee.findFirst({ where: { id: body.id, tenantId: ctx.tenantId } })
  if (!employee) return fail('NOT_FOUND', 'Employee not found', 404)
  const updated = await prisma.employee.update({
    where: { id: employee.id },
    data: {
      name: body.name, position: body.position, department: body.department,
      baseSalary: body.baseSalary, status: body.status,
      ...(body.allowances ? { allowancesJson: JSON.stringify(body.allowances) } : {}),
      ...(body.deductions ? { deductionsJson: JSON.stringify(body.deductions) } : {}),
    },
  })
  await audit(ctx, 'UPDATE', 'Employee', employee.id, { status: body.status })
  return ok(updated)
})
