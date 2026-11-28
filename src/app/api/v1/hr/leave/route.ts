import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { BusinessError } from '@/server/errors'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 86_400_000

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

/** Daftar pengajuan cuti (join karyawan manual — tidak ada relation di schema). */
export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'hr.view')
  const q = parseQuery(req, listQuery)
  const where = {
    tenantId: ctx.tenantId,
    ...(q.status ? { status: q.status } : {}),
    ...(q.employeeId ? { employeeId: q.employeeId } : {}),
  }
  const [total, items] = await Promise.all([
    prisma.leaveRequest.count({ where }),
    prisma.leaveRequest.findMany({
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
  type: z.enum(['ANNUAL', 'SICK', 'UNPAID', 'OTHER']),
  startDate: z.string().regex(DATE_RE, 'Format tanggal harus YYYY-MM-DD'),
  endDate: z.string().regex(DATE_RE, 'Format tanggal harus YYYY-MM-DD'),
  reason: z.string().max(300).optional().nullable(),
})

/** Ajukan cuti; jumlah hari dihitung server (inklusif, berbasis tanggal UTC). */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'hr.manage')
  const body = await parseBody(req, createSchema)
  const employee = await prisma.employee.findFirst({ where: { id: body.employeeId, tenantId: ctx.tenantId } })
  if (!employee) return ok({ error: 'EMPLOYEE_NOT_FOUND' }, 404)
  if (employee.status !== 'ACTIVE') throw new BusinessError('BUSINESS_RULE', 'Karyawan tidak aktif tidak dapat mengajukan cuti')

  const start = parseDay(body.startDate)
  const end = parseDay(body.endDate)
  if (end.getTime() < start.getTime()) throw new BusinessError('BUSINESS_RULE', 'Tanggal selesai tidak boleh sebelum tanggal mulai')
  const days = Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1

  const leave = await prisma.leaveRequest.create({
    data: {
      tenantId: ctx.tenantId, employeeId: body.employeeId, type: body.type,
      startDate: start, endDate: end, days,
      reason: body.reason ?? null, status: 'PENDING',
    },
  })
  await audit(ctx, 'CREATE', 'LeaveRequest', leave.id, { employee: employee.code, type: body.type, days })
  return ok(leave, 201)
})

const decideSchema = z.object({
  id: z.string(),
  status: z.enum(['APPROVED', 'REJECTED']),
})

/** Setujui / tolak pengajuan cuti (hanya dari status PENDING). */
export const PUT = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'hr.manage')
  const body = await parseBody(req, decideSchema)
  const leave = await prisma.leaveRequest.findFirst({ where: { id: body.id, tenantId: ctx.tenantId } })
  if (!leave) return ok({ error: 'NOT_FOUND' }, 404)
  if (leave.status !== 'PENDING') throw new BusinessError('BUSINESS_RULE', `Pengajuan sudah diputuskan (${leave.status})`)

  const updated = await prisma.leaveRequest.update({
    where: { id: leave.id },
    data: { status: body.status, approvedBy: ctx.userId, decidedAt: new Date() },
  })
  await audit(ctx, 'UPDATE', 'LeaveRequest', leave.id, { status: body.status })
  return ok(updated)
})
