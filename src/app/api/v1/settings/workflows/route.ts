import { z } from 'zod'
import { withTenant, ok, fail, parseBody, audit } from '@/server/api'
import { requireAnyPermission, requirePermission } from '@/server/auth/session'
import { APPROVAL_DOC_TYPES } from '@/server/domain/enums'
import { DEFAULT_APPROVAL_ROLE_CODES } from '@/server/domain/rbac'
import { prisma } from '@/server/db'

export const GET = withTenant(async (_req, ctx) => {
  requireAnyPermission(ctx, ['settings.view', 'approvals.view'])
  const [workflows, roles] = await Promise.all([
    prisma.approvalWorkflow.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: { documentType: 'asc' },
      include: { steps: { orderBy: { level: 'asc' } } },
    }),
    prisma.role.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: { code: 'asc' },
      select: { code: true, name: true },
    }),
  ])
  return ok({
    workflows,
    roles,
    documentTypes: APPROVAL_DOC_TYPES,
    defaultApproverRoles: DEFAULT_APPROVAL_ROLE_CODES,
  })
})

const stepSchema = z.object({
  level: z.number().int().min(1).max(10),
  name: z.string().min(2).max(100),
  approverRoleCode: z.string().min(1),
  minAmount: z.number().nonnegative().default(0),
  maxAmount: z.number().nonnegative().nullable().optional(),
})

const upsertSchema = z.object({
  documentType: z.enum(APPROVAL_DOC_TYPES),
  name: z.string().min(2).max(120),
  isActive: z.boolean().default(true),
  steps: z.array(stepSchema).min(1).max(10),
})

export const PUT = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'settings.manage')
  const body = await parseBody(req, upsertSchema)
  const levels = body.steps.map((s) => s.level)
  if (new Set(levels).size !== levels.length) {
    return fail('VALIDATION_ERROR', 'Level step approval tidak boleh duplikat', 422)
  }
  const roleCodes = [...new Set(body.steps.map((s) => s.approverRoleCode))]
  const existingRoles = await prisma.role.findMany({
    where: { tenantId: ctx.tenantId, code: { in: roleCodes } },
    select: { code: true },
  })
  if (existingRoles.length !== roleCodes.length) {
    return fail('NOT_FOUND', 'Ada approverRoleCode yang tidak terdaftar pada tenant ini', 404)
  }

  const wf = await prisma.$transaction(async (tx) => {
    const workflow = await tx.approvalWorkflow.upsert({
      where: { tenantId_documentType: { tenantId: ctx.tenantId, documentType: body.documentType } },
      create: {
        tenantId: ctx.tenantId,
        documentType: body.documentType,
        name: body.name,
        isActive: body.isActive,
      },
      update: { name: body.name, isActive: body.isActive },
    })
    await tx.approvalStep.deleteMany({ where: { workflowId: workflow.id } })
    await tx.approvalStep.createMany({
      data: body.steps.map((s) => ({
        workflowId: workflow.id,
        level: s.level,
        name: s.name,
        approverRoleCode: s.approverRoleCode,
        minAmount: s.minAmount,
        maxAmount: s.maxAmount ?? null,
      })),
    })
    return tx.approvalWorkflow.findUnique({
      where: { id: workflow.id },
      include: { steps: { orderBy: { level: 'asc' } } },
    })
  })

  await audit(ctx, 'UPSERT', 'ApprovalWorkflow', wf?.id, { documentType: body.documentType, steps: body.steps.length })
  return ok(wf)
})
