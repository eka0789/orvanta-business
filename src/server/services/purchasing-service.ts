import { Prisma } from '@prisma/client'
import { D, DOC_TYPE } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'
import type { TenantContext } from '@/server/auth/session'
import { applyMovement } from './stock-ledger'
import { mapAccounts, postJournal } from './journal'
import { nextDocNumber } from './numbering'
import { computeItemTotals, sumTotals } from './doc-math'

type Tx = Prisma.TransactionClient

/** Convert approved PR → new draft PO (validates tenant ownership, computes header totals, marks PR CONVERTED). */
export async function createOrderFromRequest(tx: Tx, ctx: TenantContext, prId: string, supplierId: string, warehouseId: string) {
  const [pr, supplier, warehouse] = await Promise.all([
    tx.purchaseRequest.findFirst({ where: { id: prId, tenantId: ctx.tenantId }, include: { items: true } }),
    tx.supplier.findFirst({ where: { id: supplierId, tenantId: ctx.tenantId } }),
    tx.warehouse.findFirst({ where: { id: warehouseId, tenantId: ctx.tenantId } }),
  ])
  if (!pr) throw new BusinessError('NOT_FOUND', 'Purchase request not found')
  if (pr.status !== 'APPROVED') throw new BusinessError('BUSINESS_RULE', 'Only APPROVED purchase requests can be converted')
  if (!supplier) throw new BusinessError('NOT_FOUND', 'Supplier not found')
  if (!warehouse) throw new BusinessError('NOT_FOUND', 'Warehouse not found')

  const computedItems = pr.items.map((i) => ({
    productId: i.productId,
    qty: i.qty,
    price: i.estPrice,
    ...computeItemTotals({ qty: i.qty, price: i.estPrice }),
  }))
  const totals = sumTotals(computedItems)

  const po = await tx.purchaseOrder.create({
    data: {
      tenantId: ctx.tenantId,
      code: await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.PO),
      supplierId, warehouseId, orderDate: new Date(),
      subtotal: totals.subtotal,
      taxAmount: totals.taxAmount,
      total: totals.total,
      status: 'DRAFT', createdBy: ctx.userId,
      items: {
        create: computedItems.map((i) => ({
          productId: i.productId,
          qty: i.qty,
          price: i.price,
          subtotal: i.subtotal,
          taxAmount: i.taxAmount,
          total: i.total,
        })),
      },
    },
    include: { items: true },
  })

  await tx.purchaseRequest.update({ where: { id: pr.id }, data: { status: 'CONVERTED' } })
  return po
}

export interface ReceiptInput {
  purchaseOrderId: string
  receivedDate?: Date
  lines: { purchaseOrderItemId: string; qty: string | number }[]
}

/**
 * Post goods receipt: validates ≤ outstanding ordered qty, rejects duplicate lines, moves stock in at PO price,
 * recomputes weighted average. (Inventory journal for purchase happens on supplier
 * invoice posting to keep accrual accounting correct; GR updates stock + WAC only.)
 */
export async function postGoodsReceipt(tx: Tx, ctx: TenantContext, input: ReceiptInput) {
  const po = await tx.purchaseOrder.findFirst({
    where: { id: input.purchaseOrderId, tenantId: ctx.tenantId },
    include: { items: { include: { product: true } } },
  })
  if (!po) throw new BusinessError('NOT_FOUND', 'Purchase order not found')
  if (!['CONFIRMED', 'PARTIALLY_RECEIVED'].includes(po.status)) {
    throw new BusinessError('BUSINESS_RULE', `Purchase order must be confirmed before receiving (current: ${po.status})`)
  }
  if (!input.lines.length) throw new BusinessError('VALIDATION_ERROR', 'Receipt lines cannot be empty')

  const seenItemIds = new Set<string>()
  for (const l of input.lines) {
    if (seenItemIds.has(l.purchaseOrderItemId)) {
      throw new BusinessError('VALIDATION_ERROR', `Duplicate purchaseOrderItemId in receipt lines: ${l.purchaseOrderItemId}`)
    }
    seenItemIds.add(l.purchaseOrderItemId)
    const item = po.items.find((i) => i.id === l.purchaseOrderItemId)
    if (!item) throw new BusinessError('NOT_FOUND', `PO item not found: ${l.purchaseOrderItemId}`)
    const outstanding = item.qty.minus(item.receivedQty)
    const qty = D(l.qty)
    if (qty.lte(0)) throw new BusinessError('BUSINESS_RULE', 'Received qty must be positive')
    if (qty.greaterThan(outstanding)) {
      throw new BusinessError('BUSINESS_RULE', `Cannot receive ${qty.toFixed(2)} of ${item.product.code}: outstanding ${outstanding.toFixed(2)}`)
    }
  }

  const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.GR)
  const receivedDate = input.receivedDate ?? new Date()

  const gr = await tx.goodsReceipt.create({
    data: {
      tenantId: ctx.tenantId, code, purchaseOrderId: po.id, warehouseId: po.warehouseId,
      receivedDate, status: 'DRAFT', createdBy: ctx.userId,
      items: {
        create: input.lines.map((l) => {
          const item = po.items.find((i) => i.id === l.purchaseOrderItemId)!
          return { purchaseOrderItemId: item.id, productId: item.productId, qty: D(l.qty), unitCost: item.price }
        }),
      },
    },
    include: { items: true },
  })

  for (const grItem of gr.items) {
    const poItem = po.items.find((i) => i.id === grItem.purchaseOrderItemId)!
    if (poItem.product.type !== 'SERVICE') {
      const effectiveCost = D(poItem.qty).gt(0)
        ? D(poItem.subtotal).div(D(poItem.qty)).toDecimalPlaces(4)
        : D(poItem.price)
      await applyMovement(tx, ctx, {
        warehouseId: po.warehouseId, productId: grItem.productId,
        qty: D(grItem.qty), unitCost: effectiveCost,
        type: 'PURCHASE_RECEIPT', refType: 'GOODS_RECEIPT', refId: gr.id, refNo: code,
        movedAt: receivedDate,
      })
    }
    await tx.purchaseOrderItem.update({
      where: { id: poItem.id },
      data: { receivedQty: { increment: D(grItem.qty) } },
    })
  }

  const refreshed = await tx.purchaseOrder.findUnique({ where: { id: po.id }, include: { items: true } })
  const allReceived = refreshed!.items.every((i) => i.receivedQty.gte(i.qty))
  const anyReceived = refreshed!.items.some((i) => i.receivedQty.greaterThan(0))
  const newPoStatus = allReceived ? 'COMPLETED' : anyReceived ? 'PARTIALLY_RECEIVED' : po.status
  const updatedPo = await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: newPoStatus } })
  const posted = await tx.goodsReceipt.update({ where: { id: gr.id }, data: { status: 'POSTED', postedAt: new Date() } })

  return { goodsReceipt: posted, purchaseOrder: updatedPo }
}

/** Post supplier invoice from PO (only uninvoiced received qty). Journal: Dr Inventory + Tax In, Cr AP. */
export async function postSupplierInvoiceFromOrder(tx: Tx, ctx: TenantContext, p: {
  purchaseOrderId: string; invoiceDate?: Date; documentNo?: string
}) {
  const po = await tx.purchaseOrder.findFirst({
    where: { id: p.purchaseOrderId, tenantId: ctx.tenantId },
    include: { items: true },
  })
  if (!po) throw new BusinessError('NOT_FOUND', 'Purchase order not found')
  if (!['PARTIALLY_RECEIVED', 'COMPLETED'].includes(po.status)) {
    throw new BusinessError('BUSINESS_RULE', 'Supplier invoice requires received goods')
  }
  const billableItems = po.items
    .map((i) => ({ item: i, billableQty: D(i.receivedQty).minus(D(i.invoicedQty)) }))
    .filter((x) => x.billableQty.greaterThan(0))
  if (billableItems.length === 0) {
    throw new BusinessError('BUSINESS_RULE', 'Nothing uninvoiced received to invoice')
  }

  const items = billableItems.map(({ item: i, billableQty }) => {
    const t = computeItemTotals({ qty: billableQty, price: i.price, discountPercent: i.discountPercent, taxRatePercent: i.taxRatePercent })
    return { productId: i.productId, qty: billableQty, price: i.price, discountPercent: i.discountPercent, taxRatePercent: i.taxRatePercent, ...t }
  })
  const totals = sumTotals(items)
  const invoiceDate = p.invoiceDate ?? new Date()
  const term = (await tx.supplier.findUnique({ where: { id: po.supplierId } }))?.paymentTermDays ?? 0
  const dueDate = new Date(invoiceDate.getTime() + term * 86400_000)

  const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.SI)
  const invoice = await tx.supplierInvoice.create({
    data: {
      tenantId: ctx.tenantId, code, supplierId: po.supplierId, purchaseOrderId: po.id,
      invoiceDate, dueDate, status: 'DRAFT',
      subtotal: totals.subtotal, discountAmount: 0, taxAmount: totals.taxAmount, total: totals.total,
      notes: p.documentNo ? `Supplier document: ${p.documentNo}` : undefined,
      createdBy: ctx.userId,
      items: { create: items.map((i) => ({ productId: i.productId, qty: i.qty, price: i.price, discountPercent: i.discountPercent, taxRatePercent: i.taxRatePercent, subtotal: i.subtotal, taxAmount: i.taxAmount, total: i.total })) },
    },
  })

  for (const it of billableItems) {
    await tx.purchaseOrderItem.update({
      where: { id: it.item.id },
      data: { invoicedQty: { increment: it.billableQty } },
    })
  }

  const mapKeys = totals.taxAmount.greaterThan(0) ? ['AP', 'INVENTORY', 'TAX_IN'] : ['AP', 'INVENTORY']
  const accounts = await mapAccounts(tx, ctx.tenantId, mapKeys)
  const entry = await postJournal(tx, ctx, {
    date: invoiceDate,
    description: `Supplier invoice ${code} (${po.code})`,
    sourceType: 'SUPPLIER_INVOICE',
    sourceId: invoice.id,
    lines: [
      { accountId: accounts.INVENTORY, debit: totals.subtotal },
      ...(totals.taxAmount.greaterThan(0) ? [{ accountId: accounts.TAX_IN, debit: totals.taxAmount }] : []),
      { accountId: accounts.AP, credit: totals.total },
    ],
  })

  return tx.supplierInvoice.update({
    where: { id: invoice.id },
    data: { status: 'POSTED', postedAt: new Date(), journalEntryId: entry.id },
    include: { items: true, supplier: true },
  })
}

export interface SupplierPaymentInput {
  supplierId: string
  paymentDate?: Date
  method: string
  paymentAccountId: string
  amount: string | number
  reference?: string | null
  allocations: { invoiceId: string; amount: string | number }[]
}

export async function postSupplierPayment(tx: Tx, ctx: TenantContext, input: SupplierPaymentInput) {
  const amount = D(input.amount)
  if (amount.lte(0)) throw new BusinessError('BUSINESS_RULE', 'Payment amount must be positive')
  const allocTotal = input.allocations.reduce((a, al) => a.plus(D(al.amount)), D(0))
  if (!allocTotal.eq(amount)) {
    throw new BusinessError('BUSINESS_RULE', `Allocation total (${allocTotal.toFixed(2)}) must equal payment amount (${amount.toFixed(2)})`)
  }

  const seenInvoices = new Set<string>()
  for (const al of input.allocations) {
    if (seenInvoices.has(al.invoiceId)) {
      throw new BusinessError('VALIDATION_ERROR', `Duplicate invoiceId in allocations: ${al.invoiceId}`)
    }
    seenInvoices.add(al.invoiceId)
  }

  const [supplier, paymentAccount] = await Promise.all([
    tx.supplier.findFirst({ where: { id: input.supplierId, tenantId: ctx.tenantId } }),
    tx.paymentAccount.findFirst({ where: { id: input.paymentAccountId, tenantId: ctx.tenantId } }),
  ])
  if (!supplier) throw new BusinessError('NOT_FOUND', 'Supplier not found')
  if (!paymentAccount) throw new BusinessError('NOT_FOUND', 'Payment account not found')

  const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.SP)
  const paymentDate = input.paymentDate ?? new Date()
  const payment = await tx.supplierPayment.create({
    data: {
      tenantId: ctx.tenantId, code, supplierId: input.supplierId, paymentDate,
      method: input.method, paymentAccountId: input.paymentAccountId,
      amount, reference: input.reference, status: 'DRAFT', createdBy: ctx.userId,
    },
  })

  for (const al of input.allocations) {
    const invoice = await tx.supplierInvoice.findFirst({ where: { id: al.invoiceId, tenantId: ctx.tenantId } })
    if (!invoice) throw new BusinessError('NOT_FOUND', `Invoice not found: ${al.invoiceId}`)
    if (invoice.supplierId !== input.supplierId) {
      throw new BusinessError('BUSINESS_RULE', `Invoice ${invoice.code} does not belong to supplier ${supplier.code}`)
    }
    if (!['POSTED', 'PARTIALLY_PAID'].includes(invoice.status)) {
      throw new BusinessError('BUSINESS_RULE', `Invoice ${invoice.code} is not open for payment (status: ${invoice.status})`)
    }
    const outstanding = D(invoice.total).minus(D(invoice.paidAmount)).minus(D(invoice.returnedAmount ?? 0))
    const alloc = D(al.amount)
    if (alloc.lte(0)) throw new BusinessError('BUSINESS_RULE', 'Allocation must be positive')
    if (alloc.greaterThan(outstanding)) {
      throw new BusinessError('BUSINESS_RULE', `Allocation ${alloc.toFixed(2)} exceeds outstanding ${outstanding.toFixed(2)} on ${invoice.code}`)
    }
    await tx.supplierPaymentAllocation.create({
      data: { tenantId: ctx.tenantId, paymentId: payment.id, invoiceId: invoice.id, amount: alloc },
    })
    const newPaid = D(invoice.paidAmount).plus(alloc)
    const returned = D(invoice.returnedAmount ?? 0)
    const settled = newPaid.plus(returned).gte(D(invoice.total))
    await tx.supplierInvoice.update({
      where: { id: invoice.id },
      data: { paidAmount: newPaid, status: settled ? 'PAID' : 'PARTIALLY_PAID' },
    })
  }

  const entry = await postJournal(tx, ctx, {
    date: paymentDate,
    description: `Supplier payment ${code}`,
    sourceType: 'SUPPLIER_PAYMENT',
    sourceId: payment.id,
    lines: [
      { accountId: (await mapAccounts(tx, ctx.tenantId, ['AP'])).AP, debit: amount },
      { accountId: paymentAccount.accountId, credit: amount },
    ],
  })

  return tx.supplierPayment.update({
    where: { id: payment.id },
    data: { status: 'POSTED', postedAt: new Date(), journalEntryId: entry.id },
    include: { allocations: true, supplier: true },
  })
}
