import { z } from 'zod'
import { withTenant, ok, fail, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { applyMovement } from '@/server/services/stock-ledger'
import { nextDocNumber } from '@/server/services/numbering'
import { D, DOC_TYPE } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
})

export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'inventory.view')
  const q = parseQuery(req, listQuery)
  const where = { tenantId: ctx.tenantId }
  const [total, items] = await Promise.all([
    prisma.stockTransfer.count({ where }),
    prisma.stockTransfer.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: {
        fromWarehouse: { select: { code: true, name: true } },
        toWarehouse: { select: { code: true, name: true } },
        lines: { include: { product: { select: { code: true, name: true } } } },
      },
    }),
  ])
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})

const createSchema = z.object({
  fromWarehouseId: z.string(),
  toWarehouseId: z.string(),
  transferDate: z.string().optional(),
  note: z.string().optional().nullable(),
  lines: z.array(z.object({ productId: z.string(), qty: z.number().positive() })).min(1).max(100),
})

/** Create + complete a warehouse transfer atomically (paired OUT/IN movements). */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'inventory.operation')
  const body = await parseBody(req, createSchema)
  if (body.fromWarehouseId === body.toWarehouseId) return fail('VALIDATION_ERROR', 'Source and destination warehouses must differ', 422)

  const transfer = await prisma.$transaction(async (tx) => {
    const [fromW, toW] = await Promise.all([
      tx.warehouse.findFirst({ where: { id: body.fromWarehouseId, tenantId: ctx.tenantId } }),
      tx.warehouse.findFirst({ where: { id: body.toWarehouseId, tenantId: ctx.tenantId } }),
    ])
    if (!fromW || !toW) throw new BusinessError('NOT_FOUND', 'Warehouse not found in this tenant')

    const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.TRF)
    const trf = await tx.stockTransfer.create({
      data: {
        tenantId: ctx.tenantId, code,
        fromWarehouseId: body.fromWarehouseId, toWarehouseId: body.toWarehouseId,
        transferDate: body.transferDate ? new Date(body.transferDate) : new Date(),
        status: 'DRAFT', note: body.note, createdBy: ctx.userId,
        lines: { create: body.lines.map((l) => ({ productId: l.productId, qty: D(l.qty) })) },
      },
      include: { lines: true },
    })

    // snapshot avg cost at source for the IN side
    const balances = await tx.stockBalance.findMany({
      where: { tenantId: ctx.tenantId, warehouseId: body.fromWarehouseId, productId: { in: body.lines.map((l) => l.productId) } },
    })
    for (const line of trf.lines) {
      const bal = balances.find((b) => b.productId === line.productId)
      const avgCost = bal ? D(bal.avgCost) : D(0)
      await applyMovement(tx, ctx, {
        warehouseId: trf.fromWarehouseId, productId: line.productId,
        qty: D(line.qty).negated(), unitCost: avgCost,
        type: 'TRANSFER_OUT', refType: 'STOCK_TRANSFER', refId: trf.id, refNo: code,
        movedAt: trf.transferDate,
      })
      await applyMovement(tx, ctx, {
        warehouseId: trf.toWarehouseId, productId: line.productId,
        qty: D(line.qty), unitCost: avgCost,
        type: 'TRANSFER_IN', refType: 'STOCK_TRANSFER', refId: trf.id, refNo: code,
        movedAt: trf.transferDate,
      })
    }

    const posted = await tx.stockTransfer.update({ where: { id: trf.id }, data: { status: 'COMPLETED', completedAt: new Date() } })
    await audit(ctx, 'POST', 'StockTransfer', trf.id, { code, from: fromW.code, to: toW.code })
    return posted
  })
  return ok(transfer, 201)
})
