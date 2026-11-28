import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { nextDocNumber } from '@/server/services/numbering'
import { submitForApproval } from '@/server/services/approval-service'
import { D, DOC_TYPE } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.string().optional(),
})

/** Daftar expense + nama akun & pembuat (akun di-join manual — model Expense tanpa relation). */
export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.view')
  const q = parseQuery(req, listQuery)
  const where = { tenantId: ctx.tenantId, ...(q.status ? { status: q.status } : {}) }
  const [total, items] = await Promise.all([
    prisma.expense.count({ where }),
    prisma.expense.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ])
  const accountIds = [...new Set(items.flatMap((e) => [e.categoryAccountId, e.paymentAccountId]))]
  const accounts = await prisma.account.findMany({
    where: { tenantId: ctx.tenantId, id: { in: accountIds } },
    select: { id: true, code: true, name: true },
  })
  const accountMap = new Map(accounts.map((a) => [a.id, a]))
  const creatorIds = [...new Set(items.map((e) => e.createdBy))]
  const memberships = await prisma.tenantUser.findMany({
    where: { tenantId: ctx.tenantId, userId: { in: creatorIds } },
    include: { user: { select: { name: true } } },
  })
  const creatorMap = new Map(memberships.map((m) => [m.userId, m.user.name]))
  return ok({
    items: items.map((e) => ({
      ...e,
      categoryAccount: accountMap.get(e.categoryAccountId) ?? null,
      paymentAccount: accountMap.get(e.paymentAccountId) ?? null,
      creatorName: creatorMap.get(e.createdBy) ?? null,
    })),
    pagination: { page: q.page, pageSize: q.pageSize, total },
  })
})

const createSchema = z.object({
  expenseDate: z.string().min(8),
  categoryAccountId: z.string(),
  paymentAccountId: z.string(),
  amount: z.number().positive(),
  taxAmount: z.number().nonnegative().default(0),
  description: z.string().min(3).max(500),
})

/** Buat expense (DRAFT) — akun beban harus type EXPENSE, akun bayar aktif & postable. */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.journal.create')
  const body = await parseBody(req, createSchema)

  const expense = await prisma.$transaction(async (tx) => {
    const accounts = await tx.account.findMany({ where: { id: { in: [body.categoryAccountId, body.paymentAccountId] }, tenantId: ctx.tenantId } })
    const category = accounts.find((a) => a.id === body.categoryAccountId)
    const payment = accounts.find((a) => a.id === body.paymentAccountId)
    if (!category || !category.isActive || !category.isPostable || category.type !== 'EXPENSE') {
      throw new BusinessError('BUSINESS_RULE', 'Kategori beban tidak valid (harus akun EXPENSE aktif & postable)')
    }
    if (!payment || !payment.isActive || !payment.isPostable) {
      throw new BusinessError('BUSINESS_RULE', 'Akun pembayaran tidak valid (harus akun aktif & postable)')
    }
    const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.EXP)
    return tx.expense.create({
      data: {
        tenantId: ctx.tenantId,
        code,
        expenseDate: new Date(body.expenseDate),
        categoryAccountId: body.categoryAccountId,
        paymentAccountId: body.paymentAccountId,
        amount: D(body.amount).toDecimalPlaces(2),
        taxAmount: D(body.taxAmount).toDecimalPlaces(2),
        description: body.description,
        status: 'DRAFT',
        createdBy: ctx.userId,
      },
    })
  })

  await audit(ctx, 'CREATE', 'Expense', expense.id, { code: expense.code, amount: expense.amount })
  return ok(expense, 201)
})

const submitSchema = z.object({ expenseId: z.string() })

/** Ajukan expense ke alur approval (workflow engine). */
export const PUT = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.journal.create')
  const { expenseId } = await parseBody(req, submitSchema)
  const result = await prisma.$transaction(async (tx) => {
    const expense = await tx.expense.findFirst({ where: { id: expenseId, tenantId: ctx.tenantId } })
    if (!expense) throw new BusinessError('NOT_FOUND', 'Expense not found')
    if (expense.status !== 'DRAFT') throw new BusinessError('BUSINESS_RULE', `Only DRAFT expenses can be submitted (current: ${expense.status})`)
    const approval = await submitForApproval(tx, ctx, 'EXPENSE', expense.id, expense.code, expense.amount)
    const updated = await tx.expense.update({
      where: { id: expense.id },
      data: { status: approval ? 'PENDING_APPROVAL' : 'APPROVED' },
    })
    return { expense: updated, approvalCreated: !!approval }
  })
  await audit(ctx, 'SUBMIT', 'Expense', expenseId)
  return ok(result)
})
