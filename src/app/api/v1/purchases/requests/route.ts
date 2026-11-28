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

export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'purchasing.view')
  const q = parseQuery(req, listQuery)
  const where = { tenantId: ctx.tenantId, ...(q.status ? { status: q.status } : {}) }
  const [total, items] = await Promise.all([
    prisma.purchaseRequest.count({ where }),
    prisma.purchaseRequest.findMany({
      where, orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      include: { branch: { select: { code: true, name: true } }, items: { include: { product: { select: { code: true, name: true } } } }, approvalRequests: { select: { id: true, status: true, currentLevel: true } } },
    }),
  ])
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})

const createSchema = z.object({
  branchId: z.string(),
  neededBy: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  items: z.array(z.object({ productId: z.string(), qty: z.number().positive(), estPrice: z.number().nonnegative().default(0) })).min(1).max(100),
})

export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'purchasing.pr.create')
  const body = await parseBody(req, createSchema)

  const result = await prisma.$transaction(async (tx) => {
    const branch = await tx.branch.findFirst({ where: { id: body.branchId, tenantId: ctx.tenantId } })
    if (!branch) throw new BusinessError('NOT_FOUND', 'Branch not found')
    const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.PR)
    const estimatedTotal = body.items.reduce((a, i) => a.plus(D(i.qty).times(D(i.estPrice))), D(0)).toDecimalPlaces(2)
    const pr = await tx.purchaseRequest.create({
      data: {
        tenantId: ctx.tenantId, code, branchId: body.branchId,
        requestDate: new Date(),
        neededBy: body.neededBy ? new Date(body.neededBy) : undefined,
        notes: body.notes, status: 'DRAFT', requestedBy: ctx.userId,
        items: { create: body.items.map((i) => ({ productId: i.productId, qty: D(i.qty), estPrice: D(i.estPrice) })) },
      },
      include: { items: { include: { product: { select: { code: true, name: true } } } } },
    })
    return { pr, estimatedTotal }
  })

  await audit(ctx, 'CREATE', 'PurchaseRequest', result.pr.id, { code: result.pr.code })
  return ok(result.pr, 201)
})

const submitSchema = z.object({ requestId: z.string() })

/** Submit PR for approval (uses configurable workflow engine). */
export const PUT = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'purchasing.pr.create')
  const { requestId } = await parseBody(req, submitSchema)
  const result = await prisma.$transaction(async (tx) => {
    const pr = await tx.purchaseRequest.findFirst({ where: { id: requestId, tenantId: ctx.tenantId }, include: { items: true } })
    if (!pr) throw new BusinessError('NOT_FOUND', 'Purchase request not found')
    if (pr.status !== 'DRAFT') throw new BusinessError('BUSINESS_RULE', `Only DRAFT requests can be submitted (current: ${pr.status})`)
    const estimatedTotal = pr.items.reduce((a, i) => a.plus(D(i.qty).times(D(i.estPrice))), D(0)).toDecimalPlaces(2)
    const approval = await submitForApproval(tx, ctx, 'PURCHASE_REQUEST', pr.id, pr.code, estimatedTotal)
    const updated = await tx.purchaseRequest.update({
      where: { id: pr.id },
      data: { status: approval ? 'PENDING_APPROVAL' : 'APPROVED' },
    })
    return { purchaseRequest: updated, approvalCreated: !!approval }
  })
  await audit(ctx, 'SUBMIT', 'PurchaseRequest', requestId)
  return ok(result)
})
