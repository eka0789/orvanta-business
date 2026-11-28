import { Prisma } from '@prisma/client'
import { D, DOC_TYPE } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'
import type { TenantContext } from '@/server/auth/session'
import { applyMovement, consumeReservation } from './stock-ledger'
import { mapAccounts, postJournal } from './journal'
import { nextDocNumber } from './numbering'
import { computeItemTotals, sumTotals } from './doc-math'

type Tx = Prisma.TransactionClient

/** Confirm SO → reserve stock atomically. */
export async function confirmSalesOrder(tx: Tx, ctx: TenantContext, orderId: string) {
  const so = await tx.salesOrder.findFirst({
    where: { id: orderId, tenantId: ctx.tenantId },
    include: { items: { include: { product: true } } },
  })
  if (!so) throw new BusinessError('NOT_FOUND', 'Sales order not found')
  if (so.status !== 'DRAFT') throw new BusinessError('BUSINESS_RULE', `Only DRAFT sales orders can be confirmed (current: ${so.status})`)

  for (const item of so.items) {
    if (item.product.type === 'SERVICE') continue
    await tx.stockReservation.create({
      data: {
        tenantId: ctx.tenantId, warehouseId: so.warehouseId, productId: item.productId,
        qty: item.qty.minus(item.deliveredQty), status: 'ACTIVE',
        refType: 'SALES_ORDER', refId: so.id, refNo: so.code,
      },
    })
  }
  // aggregate reserved qty per product
  const reservedByProduct = new Map<string, Prisma.Decimal>()
  for (const item of so.items) {
    if (item.product.type === 'SERVICE') continue
    reservedByProduct.set(item.productId, (reservedByProduct.get(item.productId) ?? D(0)).plus(item.qty.minus(item.deliveredQty)))
  }
  for (const [productId, qty] of reservedByProduct) {
    const balance = await tx.stockBalance.findUnique({
      where: { tenantId_warehouseId_productId: { tenantId: ctx.tenantId, warehouseId: so.warehouseId, productId } },
    })
    const onHand = balance ? D(balance.qtyOnHand) : D(0)
    const reserved = balance ? D(balance.qtyReserved) : D(0)
    const available = onHand.minus(reserved)
    if (qty.greaterThan(available)) {
      throw new BusinessError('BUSINESS_RULE', `Insufficient available stock to confirm order (need ${qty.toFixed(2)}, available ${available.toFixed(2)})`)
    }
    await tx.stockBalance.upsert({
      where: { tenantId_warehouseId_productId: { tenantId: ctx.tenantId, warehouseId: so.warehouseId, productId } },
      create: { tenantId: ctx.tenantId, warehouseId: so.warehouseId, productId, qtyOnHand: 0, qtyReserved: qty },
      update: { qtyReserved: reserved.plus(qty) },
    })
  }

  return tx.salesOrder.update({ where: { id: so.id }, data: { status: 'CONFIRMED' } })
}

export interface DeliveryInput {
  salesOrderId: string
  deliveryDate?: Date
  driver?: string
  /** SO item id → qty to deliver */
  lines: { salesOrderItemId: string; qty: string | number }[]
}

/** Post a delivery order: validates ≤ outstanding, consumes reservation, moves stock, books COGS. */
export async function postDelivery(tx: Tx, ctx: TenantContext, input: DeliveryInput) {
  const so = await tx.salesOrder.findFirst({
    where: { id: input.salesOrderId, tenantId: ctx.tenantId },
    include: { items: { include: { product: true } } },
  })
  if (!so) throw new BusinessError('NOT_FOUND', 'Sales order not found')
  if (!['CONFIRMED', 'PARTIALLY_DELIVERED'].includes(so.status)) {
    throw new BusinessError('BUSINESS_RULE', `Sales order must be confirmed before delivery (current: ${so.status})`)
  }

  const itemsByOutstanding = new Map<string, Prisma.Decimal>()
  for (const l of input.lines) {
    const item = so.items.find((i) => i.id === l.salesOrderItemId)
    if (!item) throw new BusinessError('NOT_FOUND', `Sales order item ${l.salesOrderItemId} not found`)
    const outstanding = item.qty.minus(item.deliveredQty)
    const qty = D(l.qty)
    if (qty.lte(0)) throw new BusinessError('BUSINESS_RULE', 'Delivery qty must be positive')
    if (qty.greaterThan(outstanding)) {
      throw new BusinessError('BUSINESS_RULE', `Cannot deliver ${qty.toFixed(2)} of ${item.product.code}: outstanding ${outstanding.toFixed(2)}`)
    }
    itemsByOutstanding.set(item.id, qty)
  }

  const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.DO)
  const deliveryDate = input.deliveryDate ?? new Date()

  const doDoc = await tx.deliveryOrder.create({
    data: {
      tenantId: ctx.tenantId, code, salesOrderId: so.id, warehouseId: so.warehouseId,
      deliveryDate, driver: input.driver, status: 'DRAFT', createdBy: ctx.userId,
      items: {
        create: input.lines.map((l) => {
          const item = so.items.find((i) => i.id === l.salesOrderItemId)!
          return { salesOrderItemId: item.id, productId: item.productId, qty: D(l.qty) }
        }),
      },
    },
    include: { items: true },
  })

  let cogsTotal = D(0)
  const cogsLines: { productId: string; cost: Prisma.Decimal; qty: Prisma.Decimal }[] = []

  for (const doItem of doDoc.items) {
    const soItem = so.items.find((i) => i.id === doItem.salesOrderItemId)!
    if (soItem.product.type === 'SERVICE') continue

    // consume ACTIVE reservations for this SO+product (FIFO by created)
    const reservations = await tx.stockReservation.findMany({
      where: { tenantId: ctx.tenantId, warehouseId: so.warehouseId, productId: doItem.productId, status: 'ACTIVE', refId: so.id },
      orderBy: { createdAt: 'asc' },
    })
    let remaining = D(doItem.qty)
    for (const res of reservations) {
      if (remaining.lte(0)) break
      const take = D(res.qty).lessThan(remaining) ? D(res.qty) : remaining
      if (take.greaterThan(0)) {
        // partial consume: reduce reservation then mark consumed
        if (take.eq(res.qty)) {
          await consumeReservation(tx, ctx, res.id)
        } else {
          await tx.stockReservation.update({ where: { id: res.id }, data: { qty: D(res.qty).minus(take) } })
          await tx.stockBalance.update({
            where: { tenantId_warehouseId_productId: { tenantId: ctx.tenantId, warehouseId: res.warehouseId, productId: res.productId } },
            data: { qtyReserved: { decrement: take } },
          })
        }
        remaining = remaining.minus(take)
      }
    }

    // physical stock out at avg cost (COGS snapshot)
    const balance = await tx.stockBalance.findUnique({
      where: { tenantId_warehouseId_productId: { tenantId: ctx.tenantId, warehouseId: so.warehouseId, productId: doItem.productId } },
    })
    const avgCost = balance ? D(balance.avgCost) : D(0)
    const { newOnHand, newAvg } = await applyMovement(tx, ctx, {
      warehouseId: so.warehouseId, productId: doItem.productId,
      qty: D(doItem.qty).negated(), unitCost: avgCost,
      type: 'SALES_DELIVERY', refType: 'DELIVERY_ORDER', refId: doDoc.id, refNo: code,
      movedAt: deliveryDate,
    })
    await tx.deliveryOrderItem.update({ where: { id: doItem.id }, data: { unitCost: newAvg } })
    await tx.salesOrderItem.update({
      where: { id: doItem.salesOrderItemId },
      data: { deliveredQty: { increment: D(doItem.qty) } },
    })
    cogsTotal = cogsTotal.plus(newAvg.times(D(doItem.qty)))
    cogsLines.push({ productId: doItem.productId, cost: newAvg, qty: D(doItem.qty) })
  }

  // COGS journal: Dr COGS, Cr Inventory
  if (cogsTotal.greaterThan(0)) {
    const accounts = await mapAccounts(tx, ctx.tenantId, ['COGS', 'INVENTORY'])
    const entry = await postJournal(tx, ctx, {
      date: deliveryDate,
      description: `COGS for delivery ${code} (${so.code})`,
      sourceType: 'DELIVERY_ORDER_COGS',
      sourceId: doDoc.id,
      lines: [
        { accountId: accounts.COGS, debit: cogsTotal, memo: 'COGS' },
        { accountId: accounts.INVENTORY, credit: cogsTotal, memo: 'Inventory out' },
      ],
    })
    await tx.deliveryOrder.update({ where: { id: doDoc.id }, data: { journalEntryId: entry.id } })
  }

  // update SO status
  const refreshed = await tx.salesOrder.findUnique({ where: { id: so.id }, include: { items: true } })
  const allDelivered = refreshed!.items.every((i) => i.deliveredQty.gte(i.qty))
  const anyDelivered = refreshed!.items.some((i) => i.deliveredQty.greaterThan(0))
  const newStatus = allDelivered ? 'COMPLETED' : anyDelivered ? 'PARTIALLY_DELIVERED' : so.status
  const updated = await tx.salesOrder.update({ where: { id: so.id }, data: { status: newStatus } })
  const posted = await tx.deliveryOrder.update({
    where: { id: doDoc.id },
    data: { status: 'POSTED', postedAt: new Date() },
  })

  return { deliveryOrder: posted, salesOrder: updated }
}

export interface InvoiceInput {
  salesOrderId: string
  invoiceDate?: Date
  /** default: invoice all delivered-but-uninvoiced qty at SO price */
}

/**
 * Post a sales invoice from a delivered sales order.
 * Journal: Dr AR (total), Cr Revenue (subtotal - discount), Cr Tax Payable.
 * Invoice qty = SO qty (billed when delivered per common practice: invoice at delivery completion).
 */
export async function postInvoiceFromOrder(tx: Tx, ctx: TenantContext, input: InvoiceInput) {
  const so = await tx.salesOrder.findFirst({
    where: { id: input.salesOrderId, tenantId: ctx.tenantId },
    include: { items: { include: { product: true } } },
  })
  if (!so) throw new BusinessError('NOT_FOUND', 'Sales order not found')
  if (!['PARTIALLY_DELIVERED', 'COMPLETED'].includes(so.status)) {
    throw new BusinessError('BUSINESS_RULE', 'Invoice can only be created after delivery has started')
  }
  const uninvoiced = so.items.filter((i) => i.deliveredQty.greaterThan(0))
  if (uninvoiced.length === 0) throw new BusinessError('BUSINESS_RULE', 'Nothing delivered to invoice')

  const items = uninvoiced.map((i) => {
    const t = computeItemTotals({ qty: i.deliveredQty, price: i.price, discountPercent: i.discountPercent, taxRatePercent: i.taxRatePercent })
    return { productId: i.productId, qty: i.deliveredQty, price: i.price, discountPercent: i.discountPercent, taxRatePercent: i.taxRatePercent, ...t }
  })
  const totals = sumTotals(items)
  const invoiceDate = input.invoiceDate ?? new Date()
  const company = await tx.company.findFirst({ where: { tenantId: ctx.tenantId }, orderBy: { id: 'asc' } })
  const term = (await tx.customer.findUnique({ where: { id: so.customerId } }))?.paymentTermDays ?? 0
  const dueDate = new Date(invoiceDate.getTime() + term * 86400_000)

  const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.INV)
  const invoice = await tx.salesInvoice.create({
    data: {
      tenantId: ctx.tenantId, code, customerId: so.customerId, salesOrderId: so.id,
      invoiceDate, dueDate, status: 'DRAFT',
      subtotal: totals.subtotal, discountAmount: 0, taxAmount: totals.taxAmount, total: totals.total,
      createdBy: ctx.userId,
      items: { create: items.map((i) => ({ productId: i.productId, qty: i.qty, price: i.price, discountPercent: i.discountPercent, taxRatePercent: i.taxRatePercent, subtotal: i.subtotal, taxAmount: i.taxAmount, total: i.total })) },
    },
  })

  const accounts = await mapAccounts(tx, ctx.tenantId, ['AR', 'SALES_REVENUE', 'TAX_OUT'])
  const netRevenue = totals.subtotal
  const entry = await postJournal(tx, ctx, {
    date: invoiceDate,
    description: `Sales invoice ${code} (${so.code})`,
    sourceType: 'SALES_INVOICE',
    sourceId: invoice.id,
    lines: [
      { accountId: accounts.AR, debit: totals.total, memo: so.customerId },
      { accountId: accounts.SALES_REVENUE, credit: netRevenue },
      ...(totals.taxAmount.greaterThan(0) ? [{ accountId: accounts.TAX_OUT, credit: totals.taxAmount }] : []),
    ],
  })

  const posted = await tx.salesInvoice.update({
    where: { id: invoice.id },
    data: { status: 'POSTED', postedAt: new Date(), journalEntryId: entry.id },
    include: { items: true, customer: true },
  })
  return posted
}

export interface PaymentInput {
  customerId: string
  paymentDate?: Date
  method: string
  paymentAccountId: string
  amount: string | number
  reference?: string | null
  allocations: { invoiceId: string; amount: string | number }[]
}

/** Customer payment with allocations; validates overpayment & updates invoice statuses. */
export async function postCustomerPayment(tx: Tx, ctx: TenantContext, input: PaymentInput) {
  const amount = D(input.amount)
  if (amount.lte(0)) throw new BusinessError('BUSINESS_RULE', 'Payment amount must be positive')
  const allocTotal = input.allocations.reduce((a, al) => a.plus(D(al.amount)), D(0))
  if (!allocTotal.eq(amount)) {
    throw new BusinessError('BUSINESS_RULE', `Allocation total (${allocTotal.toFixed(2)}) must equal payment amount (${amount.toFixed(2)})`)
  }

  const paymentAccount = await tx.paymentAccount.findFirst({ where: { id: input.paymentAccountId, tenantId: ctx.tenantId } })
  if (!paymentAccount) throw new BusinessError('NOT_FOUND', 'Payment account not found')

  const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.CP)
  const paymentDate = input.paymentDate ?? new Date()

  const payment = await tx.customerPayment.create({
    data: {
      tenantId: ctx.tenantId, code, customerId: input.customerId, paymentDate,
      method: input.method, paymentAccountId: input.paymentAccountId,
      amount, reference: input.reference, status: 'DRAFT', createdBy: ctx.userId,
    },
  })

  for (const al of input.allocations) {
    const invoice = await tx.salesInvoice.findFirst({ where: { id: al.invoiceId, tenantId: ctx.tenantId } })
    if (!invoice) throw new BusinessError('NOT_FOUND', `Invoice not found: ${al.invoiceId}`)
    if (!['POSTED', 'PARTIALLY_PAID'].includes(invoice.status)) {
      throw new BusinessError('BUSINESS_RULE', `Invoice ${invoice.code} is not open for payment (status: ${invoice.status})`)
    }
    const outstanding = D(invoice.total).minus(D(invoice.paidAmount)).minus(D(invoice.returnedAmount ?? 0))
    const alloc = D(al.amount)
    if (alloc.lte(0)) throw new BusinessError('BUSINESS_RULE', 'Allocation must be positive')
    if (alloc.greaterThan(outstanding)) {
      throw new BusinessError('BUSINESS_RULE', `Allocation ${alloc.toFixed(2)} exceeds outstanding ${outstanding.toFixed(2)} on ${invoice.code}`)
    }
    await tx.paymentAllocation.create({
      data: { tenantId: ctx.tenantId, paymentId: payment.id, invoiceId: invoice.id, amount: alloc },
    })
    const newPaid = D(invoice.paidAmount).plus(alloc)
    const returned = D(invoice.returnedAmount ?? 0)
    const settled = newPaid.plus(returned).gte(D(invoice.total))
    await tx.salesInvoice.update({
      where: { id: invoice.id },
      data: { paidAmount: newPaid, status: settled ? 'PAID' : 'PARTIALLY_PAID' },
    })
  }

  const accounts = await mapAccounts(tx, ctx.tenantId, [paymentAccount.type === 'CASH' ? 'CASH' : 'BANK', 'AR'])
  const entry = await postJournal(tx, ctx, {
    date: paymentDate,
    description: `Customer payment ${code}`,
    sourceType: 'CUSTOMER_PAYMENT',
    sourceId: payment.id,
    lines: [
      { accountId: paymentAccount.accountId, debit: amount, memo: input.method },
      { accountId: accounts.AR, credit: amount },
    ],
  })

  const posted = await tx.customerPayment.update({
    where: { id: payment.id },
    data: { status: 'POSTED', postedAt: new Date(), journalEntryId: entry.id },
    include: { allocations: true, customer: true },
  })
  return posted
}
