import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { D } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** 'YYYY-MM-DD' → Date tengah malam UTC. */
function parseDay(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`)
}

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
  employeeId: z.string().optional(),
})

/** Daftar pengajuan lembur (join karyawan manual — tidak ada relation di schema). */
export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'hr.view')
  const q = parseQuery(req, listQuery)
  const where = {
    tenantId: ctx.tenantId,
    ...(q.status ? { status: q.status } : {}),
    ...(q.employeeId ? { employeeId: q.employeeId } : {}),
  }
  const [total, items] = await Promise.all([
    prisma.overtimeRequest.count({ where }),
    prisma.overtimeRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ])
  const employeeIds = [...new Set(items.map((i) => i.employeeId))]
  const employees = await prisma.employee.findMany({
    where: { id: { in: employeeIds }, tenantId: ctx.tenantId },
    select: { id: true, code: true, name: true, position: true },
  })
  const employeeMap = new Map(employees.map((e) => [e.id, e]))
  return ok({
    items: items.map((i) => ({ ...i, employee: employeeMap.get(i.employeeId) ?? null })),
    pagination: { page: q.page, pageSize: q.pageSize, total },
  })
})

const createSchema = z.object({
  employeeId: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal harus YYYY-MM-DD'),
  hours: z.number().positive().max(24),
  ratePerHour: z.number().nonnegative(),
  reason: z.string().max(300).optional().nullable(),
})

/** Ajukan lembur; amount = hours × ratePerHour dihitung server (Decimal). */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'hr.manage')
  const body = await parseBody(req, createSchema)
  const employee = await prisma.employee.findFirst({ where: { id: body.employeeId, tenantId: ctx.tenantId } })
  if (!employee) return ok({ error: 'EMPLOYEE_NOT_FOUND' }, 404)
  if (employee.status !== 'ACTIVE') throw new BusinessError('BUSINESS_RULE', 'Karyawan tidak aktif tidak dapat mengajukan lembur')

  const hours = D(body.hours)
  const rate = D(body.ratePerHour)
  const ot = await prisma.overtimeRequest.create({
    data: {
      tenantId: ctx.tenantId, employeeId: body.employeeId,
      date: parseDay(body.date),
      hours, ratePerHour: rate, amount: hours.times(rate),
      reason: body.reason ?? null, status: 'PENDING',
    },
  })
  await audit(ctx, 'CREATE', 'OvertimeRequest', ot.id, { employee: employee.code, hours: body.hours, amount: ot.amount })
  return ok(ot, 201)
})

const decideSchema = z.object({
  id: z.string(),
  status: z.enum(['APPROVED', 'REJECTED']),
})

/** Setujui / tolak lembur (hanya dari status PENDING). Lembur disetujui masuk payroll periode berikutnya. */
export const PUT = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'hr.manage')
  const body = await parseBody(req, decideSchema)
  const ot = await prisma.overtimeRequest.findFirst({ where: { id: body.id, tenantId: ctx.tenantId } })
  if (!ot) return ok({ error: 'NOT_FOUND' }, 404)
  if (ot.status !== 'PENDING') throw new BusinessError('BUSINESS_RULE', `Pengajuan sudah diputuskan (${ot.status})`)

  const updated = await prisma.overtimeRequest.update({
    where: { id: ot.id },
    data: { status: body.status, approvedBy: ctx.userId },
  })
  await audit(ctx, 'UPDATE', 'OvertimeRequest', ot.id, { status: body.status })
  return ok(updated)
})
