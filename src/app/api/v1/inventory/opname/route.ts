import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, parseQuery, audit, withIdempotency } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { applyMovement } from '@/server/services/stock-ledger'
import { mapAccounts, postJournal } from '@/server/services/journal'
import { nextDocNumber } from '@/server/services/numbering'
import { D, DOC_TYPE } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.string().optional(),
})

/** Daftar dokumen stock opname (riwayat pelaporan hasil hitung fisik). */
export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'inventory.view')
  const q = parseQuery(req, listQuery)
  const where = { tenantId: ctx.tenantId, ...(q.status ? { status: q.status } : {}) }
  const [total, items] = await Promise.all([
    prisma.stockOpname.count({ where }),
    prisma.stockOpname.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: {
        lines: { include: { product: { select: { code: true, name: true } } }, orderBy: { id: 'asc' } },
      },
    }),
  ])
  // StockOpname tidak memiliki relation ke Warehouse — join manual per tenant
  const warehouseIds = [...new Set(items.map((i) => i.warehouseId))]
  const warehouses = await prisma.warehouse.findMany({
    where: { id: { in: warehouseIds }, tenantId: ctx.tenantId },
    select: { id: true, code: true, name: true },
  })
  const warehouseMap = new Map(warehouses.map((w) => [w.id, w]))
  return ok({
    items: items.map((i) => ({
      ...i,
      warehouse: warehouseMap.get(i.warehouseId) ?? { code: '—', name: '(gudang terhapus)' },
    })),
    pagination: { page: q.page, pageSize: q.pageSize, total },
  })
})

const createSchema = z.object({
  warehouseId: z.string(),
  opnameDate: z.string().optional(),
  notes: z.string().max(300).optional().nullable(),
  lines: z.array(z.object({
    productId: z.string(),
    countedQty: z.number().nonnegative(),
  })).min(1).max(200),
})

/**
 * Stock Opname (FR-007): hitung fisik per gudang → selisih otomatis menjadi
 * adjustment ledger (ADJUSTMENT_IN/OUT) + jurnal penyesuaian (Dr/Cr Inventory
 * vs Inventory Adjustment) dalam SATU transaksi atomik. Status langsung POSTED.
 */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'inventory.operation')
  const body = await parseBody(req, createSchema)
  const warehouse = await prisma.warehouse.findFirst({ where: { id: body.warehouseId, tenantId: ctx.tenantId } })
  if (!warehouse) return ok({ error: 'WAREHOUSE_NOT_FOUND' }, 404)

  const productIds = [...new Set(body.lines.map((l) => l.productId))]
  if (productIds.length !== body.lines.length) return ok({ error: 'DUPLICATE_PRODUCT' }, 422)

  const opnameDate = body.opnameDate ? new Date(body.opnameDate) : new Date()

  const { result, replayed } = await withIdempotency<{ id: string; code: string }>(
    ctx, req, '/api/v1/inventory/opname',
    async () => {
      return prisma.$transaction(async (tx) => {
        const products = await tx.product.findMany({
          where: { id: { in: productIds }, tenantId: ctx.tenantId },
          select: { id: true, code: true },
        })
        if (products.length !== productIds.length) throw new BusinessError('NOT_FOUND', 'Ada produk yang tidak ditemukan di tenant ini')
        const serviceProduct = await tx.product.findFirst({
          where: { id: { in: productIds }, tenantId: ctx.tenantId, type: 'SERVICE' },
          select: { code: true },
        })
        if (serviceProduct) throw new BusinessError('BUSINESS_RULE', `Produk jasa ${serviceProduct.code} tidak memiliki stok fisik`)

        const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.OPN)

        // Snapshot system qty + avg cost dari StockBalance (0 bila belum ada saldo)
        const balances = await tx.stockBalance.findMany({
          where: { tenantId: ctx.tenantId, warehouseId: body.warehouseId, productId: { in: productIds } },
        })
        const balanceMap = new Map(balances.map((b) => [b.productId, b]))

        const opname = await tx.stockOpname.create({
          data: {
            tenantId: ctx.tenantId, code, warehouseId: body.warehouseId,
            opnameDate, notes: body.notes ?? null,
            status: 'POSTED', createdBy: ctx.userId,
            lines: {
              create: body.lines.map((l) => {
                const balance = balanceMap.get(l.productId)
                const systemQty = balance ? D(balance.qtyOnHand) : D(0)
                const countedQty = D(l.countedQty)
                return {
                  productId: l.productId,
                  systemQty,
                  countedQty,
                  diff: countedQty.minus(systemQty),
                }
              }),
            },
          },
          include: { lines: true },
        })

        // Terapkan selisih ke ledger + kumpulkan nilai penyesuaian (± diff × avgCost)
        let netValue = D(0)
        for (const line of opname.lines) {
          const diff = D(line.diff)
          if (diff.isZero()) continue
          const balance = balanceMap.get(line.productId)
          const avgCost = balance ? D(balance.avgCost) : D(0)
          const { newAvg } = await applyMovement(tx, ctx, {
            warehouseId: body.warehouseId,
            productId: line.productId,
            qty: diff,
            unitCost: avgCost, // inbound dinilai pada avg cost berjalan; outbound memakai avg cost berjalan
            type: diff.greaterThan(0) ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
            refType: 'STOCK_OPNAME', refId: opname.id, refNo: code,
            note: `Stock opname ${code}`,
            movedAt: opnameDate,
          })
          // nilai jurnal memakai avg cost efektif (avgCost lama untuk out, konsisten dengan ledger)
          netValue = netValue.plus(diff.greaterThan(0)
            ? diff.times(avgCost.isZero() ? newAvg : avgCost)
            : newAvg.times(diff.abs()))
        }

        // Jurnal penyesuaian otomatis: net positif → Dr Inventory / Cr Inventory Adjustment
        if (netValue.greaterThan(0) || netValue.lessThan(0)) {
          const accounts = await mapAccounts(tx, ctx.tenantId, ['INVENTORY', 'INVENTORY_ADJUSTMENT'])
          const value = netValue.abs()
          const entry = await postJournal(tx, ctx, {
            date: opnameDate,
            description: `Stock opname ${code} (${warehouse.code})`,
            sourceType: 'STOCK_OPNAME', sourceId: opname.id,
            lines: netValue.greaterThan(0)
              ? [
                  { accountId: accounts.INVENTORY, debit: value },
                  { accountId: accounts.INVENTORY_ADJUSTMENT, credit: value },
                ]
              : [
                  { accountId: accounts.INVENTORY_ADJUSTMENT, debit: value },
                  { accountId: accounts.INVENTORY, credit: value },
                ],
          })
          void entry // StockOpname tanpa kolom journalEntryId — jejak via sourceType/sourceId
        }

        await audit(ctx, 'POST', 'StockOpname', opname.id, { code, warehouse: warehouse.code, lines: opname.lines.length })
        return { id: opname.id, code }
      })
    },
  )
  return ok({ ...result, replayed }, 201)
})
