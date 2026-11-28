import { Prisma } from '@prisma/client'

export interface ItemTotals {
  subtotal: Prisma.Decimal // qty * price * (1 - disc%)
  taxAmount: Prisma.Decimal
  total: Prisma.Decimal
}

/** Single source of truth for line math (money: Decimal only, rounding 2dp). */
export function computeItemTotals(p: {
  qty: string | number | Prisma.Decimal
  price: string | number | Prisma.Decimal
  discountPercent?: string | number | Prisma.Decimal
  taxRatePercent?: string | number | Prisma.Decimal
}): ItemTotals {
  const qty = new Prisma.Decimal(p.qty)
  const price = new Prisma.Decimal(p.price)
  const disc = new Prisma.Decimal(p.discountPercent ?? 0)
  const taxRate = new Prisma.Decimal(p.taxRatePercent ?? 0)

  const gross = qty.times(price)
  const subtotal = gross.times(new Prisma.Decimal(1).minus(disc.div(100))).toDecimalPlaces(2)
  const taxAmount = subtotal.times(taxRate.div(100)).toDecimalPlaces(2)
  return { subtotal, taxAmount, total: subtotal.plus(taxAmount) }
}

export function sumTotals(items: ItemTotals[]) {
  return items.reduce(
    (acc, it) => ({
      subtotal: acc.subtotal.plus(it.subtotal),
      taxAmount: acc.taxAmount.plus(it.taxAmount),
      total: acc.total.plus(it.total),
    }),
    { subtotal: new Prisma.Decimal(0), taxAmount: new Prisma.Decimal(0), total: new Prisma.Decimal(0) },
  )
}
