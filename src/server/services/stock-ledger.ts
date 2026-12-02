import { Prisma } from '@prisma/client'
import { D, type MovementType } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'
import type { TenantContext } from '@/server/auth/session'

type Tx = Prisma.TransactionClient

export interface MovementInput {
  warehouseId: string
  productId: string
  qty: string | number | Prisma.Decimal // signed: + in, - out
  unitCost?: string | number | Prisma.Decimal
  type: MovementType
  refType?: string
  refId?: string
  refNo?: string
  note?: string
  movedAt?: Date
}

/**
 * Apply one stock movement inside the caller's DB transaction.
 * Guarantees (per master spec Module C):
 *  - immutable ledger row + atomic balance update (same transaction)
 *  - weighted-average cost recomputed on inbound
 *  - negative stock and consuming reserved stock prevented
 */
export async function applyMovement(tx: Tx, ctx: TenantContext, input: MovementInput) {
  const qty = D(input.qty)
  if (qty.isZero()) throw new BusinessError('BUSINESS_RULE', 'Movement quantity cannot be zero')

  // tenant-owned entities check (IDOR guard)
  const [warehouse, product] = await Promise.all([
    tx.warehouse.findFirst({ where: { id: input.warehouseId, tenantId: ctx.tenantId } }),
    tx.product.findFirst({ where: { id: input.productId, tenantId: ctx.tenantId } }),
  ])
  if (!warehouse) throw new BusinessError('NOT_FOUND', 'Warehouse not found in this tenant')
  if (!product) throw new BusinessError('NOT_FOUND', 'Product not found in this tenant')
  if (product.type === 'SERVICE') throw new BusinessError('BUSINESS_RULE', 'Service items do not carry stock')

  const balance = await tx.stockBalance.findUnique({
    where: { tenantId_warehouseId_productId: { tenantId: ctx.tenantId, warehouseId: input.warehouseId, productId: input.productId } },
  })

  const onHand = balance ? D(balance.qtyOnHand) : D(0)
  const reserved = balance ? D(balance.qtyReserved) : D(0)
  const currentAvg = balance ? D(balance.avgCost) : D(0)
  const unitCost = D(input.unitCost ?? 0)
  if (unitCost.lessThan(0)) throw new BusinessError('BUSINESS_RULE', 'Unit cost cannot be negative')

  let newOnHand: Prisma.Decimal
  let newAvg: Prisma.Decimal

  if (qty.greaterThan(0)) {
    // inbound → weighted average cost
    const totalValue = onHand.plus(qty).isZero() ? D(0) : onHand.times(currentAvg).plus(qty.times(unitCost))
    newOnHand = onHand.plus(qty)
    newAvg = newOnHand.isZero() ? D(0) : totalValue.div(newOnHand)
  } else {
    // outbound → keep avg cost, check negative stock & reserved stock protection
    newOnHand = onHand.plus(qty)
    newAvg = currentAvg
    if (newOnHand.lessThan(0)) {
      throw new BusinessError(
        'BUSINESS_RULE',
        `Insufficient stock for ${product.code} in warehouse ${warehouse.code}: on hand ${onHand.toFixed(2)}, requested ${qty.abs().toFixed(2)}`,
      )
    }
    if (newOnHand.lessThan(reserved)) {
      const available = onHand.minus(reserved)
      throw new BusinessError(
        'BUSINESS_RULE',
        `Insufficient unreserved stock for ${product.code} in warehouse ${warehouse.code}: available ${available.toFixed(2)} (${reserved.toFixed(2)} reserved), requested ${qty.abs().toFixed(2)}`,
      )
    }
  }

  if (balance) {
    await tx.stockBalance.update({
      where: { id: balance.id },
      data: { qtyOnHand: newOnHand, avgCost: newAvg },
    })
  } else {
    if (qty.lessThan(0)) throw new BusinessError('BUSINESS_RULE', 'Cannot issue stock for a product with no balance record')
    await tx.stockBalance.create({
      data: { tenantId: ctx.tenantId, warehouseId: input.warehouseId, productId: input.productId, qtyOnHand: newOnHand, avgCost: newAvg },
    })
  }

  const movement = await tx.stockMovement.create({
    data: {
      tenantId: ctx.tenantId,
      warehouseId: input.warehouseId,
      productId: input.productId,
      qty,
      unitCost: qty.greaterThan(0) ? unitCost : newAvg,
      type: input.type,
      refType: input.refType,
      refId: input.refId,
      refNo: input.refNo,
      note: input.note,
      movedAt: input.movedAt ?? new Date(),
      createdBy: ctx.userId,
    },
  })
  return { movement, newOnHand, newAvg }
}

/** Reserve stock (does NOT reduce on-hand; reduces availability). */
export async function reserveStock(tx: Tx, ctx: TenantContext, p: {
  warehouseId: string; productId: string; qty: string | number | Prisma.Decimal
  refType: string; refId: string; refNo?: string
}) {
  const qty = D(p.qty)
  if (qty.lte(0)) throw new BusinessError('BUSINESS_RULE', 'Reservation qty must be positive')

  const balance = await tx.stockBalance.findUnique({
    where: { tenantId_warehouseId_productId: { tenantId: ctx.tenantId, warehouseId: p.warehouseId, productId: p.productId } },
  })
  const onHand = balance ? D(balance.qtyOnHand) : D(0)
  const reserved = balance ? D(balance.qtyReserved) : D(0)
  const available = onHand.minus(reserved)
  if (qty.greaterThan(available)) {
    throw new BusinessError('BUSINESS_RULE', `Insufficient available stock: available ${available.toFixed(2)}, requested ${qty.toFixed(2)}`)
  }
  await tx.stockBalance.update({ where: { id: balance!.id }, data: { qtyReserved: reserved.plus(qty) } })
  return tx.stockReservation.create({
    data: { tenantId: ctx.tenantId, warehouseId: p.warehouseId, productId: p.productId, qty, status: 'ACTIVE', refType: p.refType, refId: p.refId, refNo: p.refNo },
  })
}

export async function releaseReservation(tx: Tx, ctx: TenantContext, reservationId: string) {
  const res = await tx.stockReservation.findFirst({ where: { id: reservationId, tenantId: ctx.tenantId } })
  if (!res || res.status !== 'ACTIVE') throw new BusinessError('BUSINESS_RULE', 'Reservation is not active')
  await tx.stockReservation.update({ where: { id: res.id }, data: { status: 'RELEASED', releasedAt: new Date() } })
  await tx.stockBalance.update({
    where: { tenantId_warehouseId_productId: { tenantId: ctx.tenantId, warehouseId: res.warehouseId, productId: res.productId } },
    data: { qtyReserved: { decrement: res.qty } },
  })
}

/** Consume an active reservation at delivery time (reserved → physical out). */
export async function consumeReservation(tx: Tx, ctx: TenantContext, reservationId: string) {
  const res = await tx.stockReservation.findFirst({ where: { id: reservationId, tenantId: ctx.tenantId } })
  if (!res || res.status !== 'ACTIVE') throw new BusinessError('BUSINESS_RULE', 'Reservation is not active')
  await tx.stockReservation.update({ where: { id: res.id }, data: { status: 'CONSUMED' } })
  await tx.stockBalance.update({
    where: { tenantId_warehouseId_productId: { tenantId: ctx.tenantId, warehouseId: res.warehouseId, productId: res.productId } },
    data: { qtyReserved: { decrement: res.qty } },
  })
}
