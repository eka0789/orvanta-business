import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { withTenant, ok, fail, parseBody, parseQuery, audit, withIdempotency } from '@/server/api'
import { requirePermission, type TenantContext } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { applyMovement } from '@/server/services/stock-ledger'
import { mapAccounts, postJournal } from '@/server/services/journal'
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
  requirePermission(ctx, 'inventory.view')
  const q = parseQuery(req, listQuery)
  const where = { tenantId: ctx.tenantId, ...(q.status ? { status: q.status } : {}) }
  const [total, items] = await Promise.all([
    prisma.stockAdjustment.count({ where }),
    prisma.stockAdjustment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: { warehouse: { select: { code: true, name: true } }, lines: { include: { product: { select: { code: true, name: true } } } } },
    }),
  ])
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})

async function executeAdjustmentPosting(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  adj: {
    id: string; code: string; warehouseId: string; reason: string; adjDate: Date
    lines: { id: string; productId: string; qtyChange: Prisma.Decimal; unitCost: Prisma.Decimal }[]
  },
) {
  let totalIn = D(0)
  let totalOut = D(0)
  for (const line of adj.lines) {
    const qty = D(line.qtyChange)
    let effCost = D(line.unitCost)
    if (qty.greaterThan(0) && effCost.isZero()) {
      const bal = await tx.stockBalance.findUnique({
        where: { tenantId_warehouseId_productId: { tenantId: ctx.tenantId, warehouseId: adj.warehouseId, productId: line.productId } },
        select: { avgCost: true },
      })
      effCost = bal ? D(bal.avgCost) : D(0)
    }
    const { newAvg } = await applyMovement(tx, ctx, {
      warehouseId: adj.warehouseId, productId: line.productId,
      qty, unitCost: effCost,
      type: qty.greaterThan(0) ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
      refType: 'STOCK_ADJUSTMENT', refId: adj.id, refNo: adj.code,
      note: adj.reason,
      movedAt: adj.adjDate,
    })
    if (qty.greaterThan(0)) totalIn = totalIn.plus(qty.times(effCost))
    else totalOut = totalOut.plus(newAvg.times(qty.abs()))
  }

  const inRounded = totalIn.toDecimalPlaces(2)
  const outRounded = totalOut.toDecimalPlaces(2)
  const journalLines: { accountId: string; debit?: typeof inRounded; credit?: typeof inRounded }[] = []
  if (inRounded.greaterThan(0) || outRounded.greaterThan(0)) {
    const accounts = await mapAccounts(tx, ctx.tenantId, ['INVENTORY', 'INVENTORY_ADJUSTMENT'])
    if (inRounded.greaterThan(0)) {
      journalLines.push({ accountId: accounts.INVENTORY, debit: inRounded })
      journalLines.push({ accountId: accounts.INVENTORY_ADJUSTMENT, credit: inRounded })
    }
    if (outRounded.greaterThan(0)) {
      journalLines.push({ accountId: accounts.INVENTORY_ADJUSTMENT, debit: outRounded })
      journalLines.push({ accountId: accounts.INVENTORY, credit: outRounded })
    }
    if (journalLines.length >= 2) {
      const entry = await postJournal(tx, ctx, {
        date: adj.adjDate,
        description: `Stock adjustment ${adj.code}: ${adj.reason}`,
        sourceType: 'STOCK_ADJUSTMENT', sourceId: adj.id,
        lines: journalLines,
      })
      await tx.stockAdjustment.update({
        where: { id: adj.id },
        data: { status: 'POSTED', postedAt: new Date(), journalEntryId: entry.id },
      })
      return
    }
  }
  await tx.stockAdjustment.update({ where: { id: adj.id }, data: { status: 'POSTED', postedAt: new Date() } })
}

const createSchema = z.object({
  warehouseId: z.string(),
  reason: z.string().min(3).max(300),
  adjDate: z.string().optional(),
  lines: z.array(z.object({
    productId: z.string(),
    qtyChange: z.number(),
    unitCost: z.number().nonnegative().default(0),
    note: z.string().optional().nullable(),
  })).min(1).max(100),
})

export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'inventory.operation')
  const body = await parseBody(req, createSchema)
  const warehouse = await prisma.warehouse.findFirst({ where: { id: body.warehouseId, tenantId: ctx.tenantId } })
  if (!warehouse) return fail('NOT_FOUND', 'Warehouse not found', 404)

  const result = await withIdempotency<{ id: string; code: string; status: string }>(ctx, req, '/api/v1/inventory/adjustments', async () => {
    return prisma.$transaction(async (tx) => {
      const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.ADJ)
      const adj = await tx.stockAdjustment.create({
        data: {
          tenantId: ctx.tenantId, code, warehouseId: body.warehouseId,
          reason: body.reason, adjDate: body.adjDate ? new Date(body.adjDate) : new Date(),
          status: 'DRAFT', createdBy: ctx.userId,
          lines: {
            create: body.lines.map((l) => ({ productId: l.productId, qtyChange: D(l.qtyChange), unitCost: D(l.unitCost), note: l.note })),
          },
        },
        include: { lines: true },
      })

      const estimatedVal = body.lines.reduce(
        (a, l) => a.plus(D(Math.abs(l.qtyChange)).times(D(l.unitCost))),
        D(0),
      ).toDecimalPlaces(2)
      const approval = await submitForApproval(tx, ctx, 'STOCK_ADJUSTMENT', adj.id, code, estimatedVal)
      if (approval) {
        await tx.stockAdjustment.update({ where: { id: adj.id }, data: { status: 'PENDING_APPROVAL' } })
        await audit(ctx, 'SUBMIT', 'StockAdjustment', adj.id, { code, reason: adj.reason })
        return { id: adj.id, code, status: 'PENDING_APPROVAL' }
      }

      await executeAdjustmentPosting(tx, ctx, adj)
      await audit(ctx, 'POST', 'StockAdjustment', adj.id, { code, reason: adj.reason })
      return { id: adj.id, code, status: 'POSTED' }
    })
  })
  return ok(result, 201)
})

const postSchema = z.object({ adjustmentId: z.string() })

/** Posting StockAdjustment yang sudah berstatus APPROVED dari alur approval. */
export const PUT = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'inventory.operation')
  const { adjustmentId } = await parseBody(req, postSchema)
  const result = await prisma.$transaction(async (tx) => {
    const adj = await tx.stockAdjustment.findFirst({
      where: { id: adjustmentId, tenantId: ctx.tenantId },
      include: { lines: true },
    })
    if (!adj) throw new BusinessError('NOT_FOUND', 'Stock adjustment not found')
    if (adj.status !== 'APPROVED') {
      throw new BusinessError('BUSINESS_RULE', `Hanya adjustment berstatus APPROVED yang dapat diposting (saat ini: ${adj.status})`)
    }
    await executeAdjustmentPosting(tx, ctx, adj)
    return { id: adj.id, code: adj.code, status: 'POSTED' }
  })
  await audit(ctx, 'POST', 'StockAdjustment', adjustmentId, { code: result.code })
  return ok(result)
})
