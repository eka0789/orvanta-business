import { z } from 'zod'
import { withTenant, ok, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { decideApproval } from '@/server/services/approval-service'

const listQuery = z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'RETURNED']).default('PENDING') })

export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'approvals.view')
  const q = parseQuery(req, listQuery)
  const rawItems = await prisma.approvalRequest.findMany({
    where: { tenantId: ctx.tenantId, status: q.status },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: {
      workflow: { select: { name: true, documentType: true, steps: { orderBy: { level: 'asc' } } } },
      actions: { include: { approver: { select: { name: true } } } },
    },
  })
  const prIds = rawItems.filter((r) => r.documentType === 'PURCHASE_REQUEST').map((r) => r.documentId)
  const prs = prIds.length > 0
    ? await prisma.purchaseRequest.findMany({
        where: { id: { in: prIds }, tenantId: ctx.tenantId },
        select: { id: true, code: true, notes: true, items: { include: { product: { select: { code: true, name: true } } } } },
      })
    : []
  const prMap = new Map(prs.map((p) => [p.id, { code: p.code, notes: p.notes, items: p.items }]))
  const items = rawItems.map((r) => ({
    ...r,
    purchaseRequest: r.documentType === 'PURCHASE_REQUEST' ? (prMap.get(r.documentId) ?? null) : null,
  }))
  return ok({ items })
})

const actionSchema = z.object({
  approvalRequestId: z.string(),
  action: z.enum(['APPROVE', 'REJECT', 'RETURN']),
  note: z.string().optional().nullable(),
})

export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'approvals.decide')
  const body = await parseBody(req, actionSchema)
  const result = await prisma.$transaction(async (tx) => decideApproval(tx, ctx, body.approvalRequestId, body.action, body.note ?? undefined))
  await audit(ctx, 'APPROVAL_' + body.action, 'ApprovalRequest', body.approvalRequestId, { result })
  return ok(result)
})
