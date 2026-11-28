import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { BusinessError } from '@/server/errors'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^\d{2}:\d{2}$/
const DAY_MS = 86_400_000

/** 'YYYY-MM-DD' → Date tengah malam UTC (deterministik untuk @@unique tenant+employee+date). */
function parseDay(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`)
}

/** 'HH:MM' → DateTime pada tanggal `day` (UTC). */
function combineTime(day: string, time: string): Date {
  if (!TIME_RE.test(time)) throw new BusinessError('VALIDATION_ERROR', `Format jam tidak valid: ${time} (gunakan HH:MM)`)
  return new Date(`${day}T${time}:00.000Z`)
}

function departmentOf(e: { departmentRef?: { name: string } | null; department: string | null }): string | null {
  return e.departmentRef?.name ?? e.department ?? null
}

const querySchema = z.object({
  date: z.string().regex(DATE_RE, 'Format tanggal harus YYYY-MM-DD').optional(),
})

/** Absensi satu hari: seluruh record tanggal tsb + karyawan aktif yang belum absen. */
export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'hr.view')
  const q = parseQuery(req, querySchema)
  const day = q.date ?? new Date().toISOString().slice(0, 10)
  const start = parseDay(day)
  const end = new Date(start.getTime() + DAY_MS)

  const [records, employees] = await Promise.all([
    prisma.attendanceRecord.findMany({
      where: { tenantId: ctx.tenantId, date: { gte: start, lt: end } },
      orderBy: { date: 'asc' },
    }),
    prisma.employee.findMany({
      where: { tenantId: ctx.tenantId, status: 'ACTIVE' },
      orderBy: { code: 'asc' },
      include: { departmentRef: { select: { name: true } } },
    }),
  ])

  const employeeMap = new Map(employees.map((e) => [e.id, e]))
  const checkedInIds = new Set(records.map((r) => r.employeeId))

  return ok({
    date: day,
    records: records.map((r) => {
      const e = employeeMap.get(r.employeeId)
      return {
        id: r.id,
        employeeId: r.employeeId,
        date: r.date,
        checkIn: r.checkIn,
        checkOut: r.checkOut,
        status: r.status,
        notes: r.notes,
        employee: e
          ? { code: e.code, name: e.name, position: e.position, department: departmentOf(e) }
          : { code: '—', name: '(karyawan terhapus)', position: null, department: null },
      }
    }),
    notCheckedIn: employees
      .filter((e) => !checkedInIds.has(e.id))
      .map((e) => ({
        id: e.id, code: e.code, name: e.name, position: e.position, department: departmentOf(e),
      })),
  })
})

const upsertSchema = z.object({
  employeeId: z.string(),
  date: z.string().regex(DATE_RE, 'Format tanggal harus YYYY-MM-DD'),
  status: z.enum(['PRESENT', 'LATE', 'ABSENT', 'LEAVE', 'HOLIDAY']),
  checkIn: z.string().optional().nullable(), // 'HH:MM'
  checkOut: z.string().optional().nullable(), // 'HH:MM'
  notes: z.string().max(300).optional().nullable(),
})

/** Catat / perbarui absensi karyawan (upsert by tenant+employee+date). */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'hr.manage')
  const body = await parseBody(req, upsertSchema)
  const employee = await prisma.employee.findFirst({ where: { id: body.employeeId, tenantId: ctx.tenantId } })
  if (!employee) return ok({ error: 'EMPLOYEE_NOT_FOUND' }, 404)
  if (employee.status !== 'ACTIVE') throw new BusinessError('BUSINESS_RULE', 'Hanya karyawan aktif yang dapat diabsensi')

  const day = parseDay(body.date)
  const checkIn = body.checkIn ? combineTime(body.date, body.checkIn) : null
  const checkOut = body.checkOut ? combineTime(body.date, body.checkOut) : null

  const record = await prisma.attendanceRecord.upsert({
    where: { tenantId_employeeId_date: { tenantId: ctx.tenantId, employeeId: body.employeeId, date: day } },
    create: {
      tenantId: ctx.tenantId, employeeId: body.employeeId, date: day,
      status: body.status, checkIn, checkOut, notes: body.notes ?? null,
    },
    update: {
      status: body.status,
      checkIn, checkOut,
      notes: body.notes ?? null,
    },
  })
  await audit(ctx, 'UPSERT', 'AttendanceRecord', record.id, { employee: employee.code, date: body.date, status: body.status })
  return ok(record, 201)
})
