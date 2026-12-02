import { Prisma } from '@prisma/client'
import { D } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'
import { requirePermission } from '@/server/auth/permissions'
import type { TenantContext } from '@/server/auth/session'

type Tx = Prisma.TransactionClient

/**
 * Configurable sequential approval engine.
 * Atomicity: approve/reject/return run inside caller transaction → no double-approve
 * (ApprovalAction has @@unique([requestId, level]) as extra guard).
 * Self-approval is prohibited.
 */
export async function submitForApproval(tx: Tx, ctx: TenantContext, documentType: string, documentId: string, documentNo: string, amount: Prisma.Decimal) {
  const workflow = await tx.approvalWorkflow.findFirst({
    where: { tenantId: ctx.tenantId, documentType, isActive: true },
    include: { steps: { orderBy: { level: 'asc' } } },
  })
  if (!workflow || workflow.steps.length === 0) return null // no workflow configured → auto-advance

  const applicableSteps = workflow.steps.filter(
    (s) => amount.gte(D(s.minAmount)) && (!s.maxAmount || amount.lte(D(s.maxAmount))),
  )
  if (applicableSteps.length === 0) return null

  const request = await tx.approvalRequest.create({
    data: {
      tenantId: ctx.tenantId, workflowId: workflow.id, documentType, documentId, documentNo,
      amount, status: 'PENDING', currentLevel: applicableSteps[0].level, requestedBy: ctx.userId,
    },
  })
  await notifyApprovers(tx, ctx, request.id, applicableSteps[0], documentNo)
  return request
}

async function notifyApprovers(tx: Tx, ctx: TenantContext, requestId: string, step: { approverRoleCode: string }, documentNo: string) {
  const role = await tx.role.findFirst({ where: { tenantId: ctx.tenantId, code: step.approverRoleCode } })
  if (!role) return
  const userRoles = await tx.userRole.findMany({ where: { roleId: role.id }, include: { tenantUser: true } })
  for (const ur of userRoles) {
    if (!ur.tenantUser.isActive) continue
    await tx.notification.create({
      data: {
        tenantId: ctx.tenantId, userId: ur.tenantUser.userId,
        type: 'APPROVAL_REQUEST', title: 'Approval needed',
        body: `Document ${documentNo} awaits your approval`,
        link: '/approvals',
      },
    })
  }
  void requestId
}

async function updateDocumentStatus(tx: Tx, documentType: string, documentId: string, status: string) {
  if (documentType === 'PURCHASE_REQUEST') {
    await tx.purchaseRequest.update({ where: { id: documentId }, data: { status } })
  } else if (documentType === 'EXPENSE') {
    await tx.expense.update({ where: { id: documentId }, data: { status } })
  } else if (documentType === 'STOCK_ADJUSTMENT') {
    await tx.stockAdjustment.update({ where: { id: documentId }, data: { status } })
  }
}

export async function decideApproval(tx: Tx, ctx: TenantContext, requestId: string, action: 'APPROVE' | 'REJECT' | 'RETURN', note?: string) {
  requirePermission(ctx, 'approvals.decide')

  const request = await tx.approvalRequest.findFirst({
    where: { id: requestId, tenantId: ctx.tenantId },
    include: { workflow: { include: { steps: { orderBy: { level: 'asc' } } } } },
  })
  if (!request) throw new BusinessError('NOT_FOUND', 'Approval request not found')
  if (request.status !== 'PENDING') throw new BusinessError('BUSINESS_RULE', `Request already ${request.status}`)
  if (request.requestedBy === ctx.userId) {
    throw new BusinessError('FORBIDDEN', 'Pemohon tidak boleh menyetujui atau memutuskan pengajuannya sendiri')
  }

  const step = request.workflow.steps.find((s) => s.level === request.currentLevel)
  if (!step) throw new BusinessError('INTERNAL', 'Current approval step not found')

  // approver must hold the configured role
  const membership = await tx.tenantUser.findUnique({ where: { id: ctx.tenantUserId }, include: { roles: { include: { role: true } } } })
  const hasRole = membership?.roles.some((ur) => ur.role.code === step.approverRoleCode)
  if (!hasRole) throw new BusinessError('FORBIDDEN', `Approver must hold role ${step.approverRoleCode}`)

  await tx.approvalAction.create({
    data: { requestId: request.id, level: step.level, approverId: ctx.userId, action, note },
  })

  if (action === 'REJECT' || action === 'RETURN') {
    const finalStatus = action === 'REJECT' ? 'REJECTED' : 'RETURNED'
    await tx.approvalRequest.update({
      where: { id: request.id },
      data: { status: finalStatus, decidedAt: new Date() },
    })
    await updateDocumentStatus(tx, request.documentType, request.documentId, action === 'REJECT' ? 'REJECTED' : 'DRAFT')
    await tx.notification.create({
      data: {
        tenantId: ctx.tenantId, userId: request.requestedBy, type: 'APPROVAL_DECISION',
        title: action === 'REJECT' ? 'Document rejected' : 'Document returned for revision',
        body: `${request.documentNo}: ${note ?? ''}`,
        link: '/approvals',
      },
    })
    return { status: finalStatus }
  }

  // APPROVE → advance level or finish
  const applicableSteps = request.workflow.steps.filter(
    (s) => request.amount.gte(D(s.minAmount)) && (!s.maxAmount || request.amount.lte(D(s.maxAmount))),
  )
  const currentIdx = applicableSteps.findIndex((s) => s.level === request.currentLevel)
  const nextStep = applicableSteps[currentIdx + 1]
  if (nextStep) {
    await tx.approvalRequest.update({ where: { id: request.id }, data: { currentLevel: nextStep.level } })
    await notifyApprovers(tx, ctx, request.id, nextStep, request.documentNo ?? '')
    return { status: 'PENDING', nextLevel: nextStep.level }
  }

  await tx.approvalRequest.update({ where: { id: request.id }, data: { status: 'APPROVED', decidedAt: new Date() } })
  await updateDocumentStatus(tx, request.documentType, request.documentId, 'APPROVED')
  await tx.notification.create({
    data: {
      tenantId: ctx.tenantId, userId: request.requestedBy, type: 'APPROVAL_DECISION',
      title: 'Document approved', body: `${request.documentNo} fully approved`, link: '/approvals',
    },
  })
  return { status: 'APPROVED' }
}
