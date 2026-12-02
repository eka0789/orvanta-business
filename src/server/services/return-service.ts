import { Prisma } from '@prisma/client'
import { D, DOC_TYPE } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'
import type { TenantContext } from '@/server/auth/session'
import { applyMovement } from './stock-ledger'
import { mapAccounts, postJournal } from './journal'
import { nextDocNumber } from './numbering'

type Tx = Prisma.TransactionClient

export interface ReturnLineInput { invoiceItemId: string; qty: string | number }

export interface SalesReturnInput {
  invoiceId: string
  returnDate?: Date
  reason: string
  warehouseId?: string // wajib bila invoice tanpa sales order
  lines: ReturnLineInput[]
}

/**
 * Sales return (credit note) terhadap invoice terposting.
 * Aturan:
 *  - qty per baris ≤ (qty invoice − sudah diretur), duplikat invoiceItemId ditolak
 *  - warehouseId wajib milik tenant
 *  - total retur ≤ outstanding invoice (total − dibayar − diretur)
 *  - stok masuk kembali (SALES_RETURN) @ WAC (skip SERVICE); jurnal seimbang satu entry:
 *    Dr Revenue (+ Dr TaxOut + Dr Inventory) / Cr AR (+ Cr COGS)
 */
export async function postSalesReturn(tx: Tx, ctx: TenantContext, input: SalesReturnInput) {
  const invoice = await tx.salesInvoice.findFirst({
    where: { id: input.invoiceId, tenantId: ctx.tenantId },
    include: {
      items: { include: { product: true, salesReturnItems: { select: { qty: true } } } },
      salesOrder: { select: { warehouseId: true } },
    },
  })
  if (!invoice) throw new BusinessError('NOT_FOUND', 'Invoice not found')
  if (!['POSTED', 'PARTIALLY_PAID'].includes(invoice.status)) {
    throw new BusinessError('BUSINESS_RULE', `Only POSTED/PARTIALLY_PAID invoices can be returned (current: ${invoice.status})`)
  }
  if (!input.lines.length) throw new BusinessError('VALIDATION_ERROR', 'Return lines cannot be empty')

  const warehouseId = input.warehouseId ?? invoice.salesOrder?.warehouseId
  if (!warehouseId) throw new BusinessError('VALIDATION_ERROR', 'warehouseId required (invoice has no sales order)')
  const warehouse = await tx.warehouse.findFirst({ where: { id: warehouseId, tenantId: ctx.tenantId } })
  if (!warehouse) throw new BusinessError('NOT_FOUND', 'Warehouse not found in this tenant')

  const outstanding = D(invoice.total).minus(D(invoice.paidAmount)).minus(D(invoice.returnedAmount))
  if (outstanding.lte(0)) {
    throw new BusinessError('BUSINESS_RULE', 'Invoice fully settled — returns require an outstanding balance (refund flow is a backlog)')
  }

  let returnNet = new Prisma.Decimal(0)
  let returnTax = new Prisma.Decimal(0)
  const seenItemIds = new Set<string>()
  const lineData: { invoiceItemId: string; productId: string; qty: Prisma.Decimal; net: Prisma.Decimal; tax: Prisma.Decimal; total: Prisma.Decimal }[] = []

  for (const l of input.lines) {
    if (seenItemIds.has(l.invoiceItemId)) {
      throw new BusinessError('VALIDATION_ERROR', `Duplicate invoiceItemId in return lines: ${l.invoiceItemId}`)
    }
    seenItemIds.add(l.invoiceItemId)
    const item = invoice.items.find((i) => i.id === l.invoiceItemId)
    if (!item) throw new BusinessError('NOT_FOUND', `Invoice item not found: ${l.invoiceItemId}`)
    const qty = D(l.qty)
    if (qty.lte(0)) throw new BusinessError('BUSINESS_RULE', 'Return qty must be positive')
    const alreadyReturned = item.salesReturnItems.reduce((a, r) => a.plus(D(r.qty)), new Prisma.Decimal(0))
    const returnable = D(item.qty).minus(alreadyReturned)
    if (qty.greaterThan(returnable)) {
      throw new BusinessError('BUSINESS_RULE', `Return qty ${qty.toFixed(2)} exceeds returnable ${returnable.toFixed(2)} for ${item.product.code}`)
    }
    const net = D(item.subtotal).times(qty).div(D(item.qty)).toDecimalPlaces(2)
    const tax = D(item.taxAmount).times(qty).div(D(item.qty)).toDecimalPlaces(2)
    returnNet = returnNet.plus(net)
    returnTax = returnTax.plus(tax)
    lineData.push({ invoiceItemId: item.id, productId: item.productId, qty, net, tax, total: net.plus(tax) })
  }
  const returnTotal = returnNet.plus(returnTax)
  if (returnTotal.greaterThan(outstanding)) {
    throw new BusinessError('BUSINESS_RULE', `Return total ${returnTotal.toFixed(2)} exceeds invoice outstanding ${outstanding.toFixed(2)}`)
  }

  const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.RTN)
  const returnDate = input.returnDate ?? new Date()

  const ret = await tx.salesReturn.create({
    data: {
      tenantId: ctx.tenantId, code, invoiceId: invoice.id, warehouseId,
      returnDate, reason: input.reason, status: 'DRAFT', total: returnTotal, createdBy: ctx.userId,
      items: {
        create: lineData.map((l) => ({ invoiceItemId: l.invoiceItemId, productId: l.productId, qty: l.qty })),
      },
    },
    include: { items: true },
  })

  // stok masuk @ WAC untuk barang
  let stockValue = new Prisma.Decimal(0)
  for (const item of ret.items) {
    const invItem = invoice.items.find((i) => i.id === item.invoiceItemId)!
    if (invItem.product.type === 'SERVICE') continue
    const balance = await tx.stockBalance.findUnique({
      where: { tenantId_warehouseId_productId: { tenantId: ctx.tenantId, warehouseId, productId: item.productId } },
    })
    const avgCost = balance ? D(balance.avgCost) : D(0)
    const { newAvg } = await applyMovement(tx, ctx, {
      warehouseId, productId: item.productId, qty: D(item.qty), unitCost: avgCost,
      type: 'SALES_RETURN', refType: 'SALES_RETURN', refId: ret.id, refNo: code,
      note: input.reason, movedAt: returnDate,
    })
    await tx.salesReturnItem.update({ where: { id: item.id }, data: { unitCost: newAvg } })
    stockValue = stockValue.plus(newAvg.times(D(item.qty)))
  }
  stockValue = stockValue.toDecimalPlaces(2)

  // jurnal: Dr Revenue (+ TaxOut + Inventory) / Cr AR (+ COGS)
  const keys = ['AR', 'SALES_REVENUE']
  if (returnTax.greaterThan(0)) keys.push('TAX_OUT')
  if (stockValue.greaterThan(0)) keys.push('INVENTORY', 'COGS')
  const accounts = await mapAccounts(tx, ctx.tenantId, keys)
  const lines = [
    { accountId: accounts.SALES_REVENUE, debit: returnNet, memo: `Sales return ${code}` },
    ...(returnTax.greaterThan(0) ? [{ accountId: accounts.TAX_OUT, debit: returnTax }] : []),
    ...(stockValue.greaterThan(0) ? [{ accountId: accounts.INVENTORY, debit: stockValue }] : []),
    { accountId: accounts.AR, credit: returnTotal },
    ...(stockValue.greaterThan(0) ? [{ accountId: accounts.COGS, credit: stockValue }] : []),
  ]
  const entry = await postJournal(tx, ctx, {
    date: returnDate,
    description: `Sales return ${code} (${invoice.code}): ${input.reason}`,
    sourceType: 'SALES_RETURN',
    sourceId: ret.id,
    lines,
  })

  // update returnedQty per item + returnedAmount invoice + status
  for (const l of lineData) {
    await tx.salesInvoiceItem.update({ where: { id: l.invoiceItemId }, data: { returnedQty: { increment: l.qty } } })
  }
  const newReturned = D(invoice.returnedAmount).plus(returnTotal)
  const newOutstanding = D(invoice.total).minus(D(invoice.paidAmount)).minus(newReturned)
  const newStatus = newOutstanding.lte(0)
    ? 'PAID' // settled via return
    : D(invoice.paidAmount).greaterThan(0) || newReturned.greaterThan(0)
      ? 'PARTIALLY_PAID'
      : 'POSTED'
  await tx.salesInvoice.update({
    where: { id: invoice.id },
    data: { returnedAmount: newReturned, status: newStatus },
  })

  return tx.salesReturn.update({
    where: { id: ret.id },
    data: { status: 'POSTED', journalEntryId: entry.id },
    include: { items: { include: { product: { select: { code: true, name: true } } } } },
  })
}

export interface PurchaseReturnInput {
  invoiceId: string
  returnDate?: Date
  reason: string
  warehouseId?: string
  lines: ReturnLineInput[]
}

/** Retur pembelian: stok keluar @ WAC (skip SERVICE); Dr AP / Cr Inventory (bila > 0) + TaxIn + selisih ke Inventory Adjustment. */
export async function postPurchaseReturn(tx: Tx, ctx: TenantContext, input: PurchaseReturnInput) {
  const invoice = await tx.supplierInvoice.findFirst({
    where: { id: input.invoiceId, tenantId: ctx.tenantId },
    include: {
      items: { include: { product: true, purchaseReturnItems: { select: { qty: true } } } },
      purchaseOrder: { select: { warehouseId: true } },
    },
  })
  if (!invoice) throw new BusinessError('NOT_FOUND', 'Supplier invoice not found')
  if (!['POSTED', 'PARTIALLY_PAID'].includes(invoice.status)) {
    throw new BusinessError('BUSINESS_RULE', `Only POSTED/PARTIALLY_PAID supplier invoices can be returned (current: ${invoice.status})`)
  }
  if (!input.lines.length) throw new BusinessError('VALIDATION_ERROR', 'Return lines cannot be empty')

  const warehouseId = input.warehouseId ?? invoice.purchaseOrder?.warehouseId
  if (!warehouseId) throw new BusinessError('VALIDATION_ERROR', 'warehouseId required (invoice has no purchase order)')
  const warehouse = await tx.warehouse.findFirst({ where: { id: warehouseId, tenantId: ctx.tenantId } })
  if (!warehouse) throw new BusinessError('NOT_FOUND', 'Warehouse not found in this tenant')

  const outstanding = D(invoice.total).minus(D(invoice.paidAmount)).minus(D(invoice.returnedAmount))
  if (outstanding.lte(0)) {
    throw new BusinessError('BUSINESS_RULE', 'Invoice fully settled — returns require an outstanding balance (refund flow is a backlog)')
  }

  let returnNet = new Prisma.Decimal(0)
  let returnTax = new Prisma.Decimal(0)
  const seenItemIds = new Set<string>()
  const lineData: { invoiceItemId: string; productId: string; qty: Prisma.Decimal; net: Prisma.Decimal; tax: Prisma.Decimal; total: Prisma.Decimal }[] = []

  for (const l of input.lines) {
    if (seenItemIds.has(l.invoiceItemId)) {
      throw new BusinessError('VALIDATION_ERROR', `Duplicate invoiceItemId in return lines: ${l.invoiceItemId}`)
    }
    seenItemIds.add(l.invoiceItemId)
    const item = invoice.items.find((i) => i.id === l.invoiceItemId)
    if (!item) throw new BusinessError('NOT_FOUND', `Invoice item not found: ${l.invoiceItemId}`)
    const qty = D(l.qty)
    if (qty.lte(0)) throw new BusinessError('BUSINESS_RULE', 'Return qty must be positive')
    const alreadyReturned = item.purchaseReturnItems.reduce((a, r) => a.plus(D(r.qty)), new Prisma.Decimal(0))
    const returnable = D(item.qty).minus(alreadyReturned)
    if (qty.greaterThan(returnable)) {
      throw new BusinessError('BUSINESS_RULE', `Return qty ${qty.toFixed(2)} exceeds returnable ${returnable.toFixed(2)} for ${item.product.code}`)
    }
    const net = D(item.subtotal).times(qty).div(D(item.qty)).toDecimalPlaces(2)
    const tax = D(item.taxAmount).times(qty).div(D(item.qty)).toDecimalPlaces(2)
    returnNet = returnNet.plus(net)
    returnTax = returnTax.plus(tax)
    lineData.push({ invoiceItemId: item.id, productId: item.productId, qty, net, tax, total: net.plus(tax) })
  }
  const returnTotal = returnNet.plus(returnTax)
  if (returnTotal.greaterThan(outstanding)) {
    throw new BusinessError('BUSINESS_RULE', `Return total ${returnTotal.toFixed(2)} exceeds invoice outstanding ${outstanding.toFixed(2)}`)
  }

  const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.PTR)
  const returnDate = input.returnDate ?? new Date()
  const ret = await tx.purchaseReturn.create({
    data: {
      tenantId: ctx.tenantId, code, invoiceId: invoice.id, warehouseId,
      returnDate, reason: input.reason, status: 'DRAFT', total: returnTotal, createdBy: ctx.userId,
      items: { create: lineData.map((l) => ({ invoiceItemId: l.invoiceItemId, productId: l.productId, qty: l.qty })) },
    },
    include: { items: true },
  })

  let stockValue = new Prisma.Decimal(0)
  for (const item of ret.items) {
    const invItem = invoice.items.find((i) => i.id === item.invoiceItemId)!
    if (invItem.product.type === 'SERVICE') continue
    const balance = await tx.stockBalance.findUnique({
      where: { tenantId_warehouseId_productId: { tenantId: ctx.tenantId, warehouseId, productId: item.productId } },
    })
    const avgCost = balance ? D(balance.avgCost) : D(0)
    const { newAvg } = await applyMovement(tx, ctx, {
      warehouseId, productId: item.productId, qty: D(item.qty).negated(), unitCost: avgCost,
      type: 'PURCHASE_RETURN', refType: 'PURCHASE_RETURN', refId: ret.id, refNo: code,
      note: input.reason, movedAt: returnDate,
    })
    await tx.purchaseReturnItem.update({ where: { id: item.id }, data: { unitCost: newAvg } })
    stockValue = stockValue.plus(newAvg.times(D(item.qty)))
  }
  stockValue = stockValue.toDecimalPlaces(2)

  const priceValue = returnNet // nilai persediaan menurut harga invoice
  const diff = priceValue.minus(stockValue).toDecimalPlaces(2) // selisih harga invoice vs WAC → adjustment
  const keys = ['AP']
  if (stockValue.greaterThan(0)) keys.push('INVENTORY')
  if (returnTax.greaterThan(0)) keys.push('TAX_IN')
  if (!diff.isZero()) keys.push('INVENTORY_ADJUSTMENT')
  const accounts = await mapAccounts(tx, ctx.tenantId, keys)

  const lines = [
    { accountId: accounts.AP, debit: returnTotal },
    ...(stockValue.greaterThan(0) ? [{ accountId: accounts.INVENTORY, credit: stockValue }] : []),
    ...(returnTax.greaterThan(0) ? [{ accountId: accounts.TAX_IN, credit: returnTax }] : []),
  ]
  if (diff.greaterThan(0)) lines.push({ accountId: accounts.INVENTORY_ADJUSTMENT, credit: diff })
  else if (diff.lessThan(0)) lines.push({ accountId: accounts.INVENTORY_ADJUSTMENT, debit: diff.abs() })

  const entry = await postJournal(tx, ctx, {
    date: returnDate,
    description: `Purchase return ${code} (${invoice.code}): ${input.reason}`,
    sourceType: 'PURCHASE_RETURN',
    sourceId: ret.id,
    lines,
  })

  for (const l of lineData) {
    await tx.supplierInvoiceItem.update({ where: { id: l.invoiceItemId }, data: { returnedQty: { increment: l.qty } } })
  }
  const newReturned = D(invoice.returnedAmount).plus(returnTotal)
  const newOutstanding = D(invoice.total).minus(D(invoice.paidAmount)).minus(newReturned)
  const newStatus = newOutstanding.lte(0)
    ? 'PAID'
    : D(invoice.paidAmount).greaterThan(0) || newReturned.greaterThan(0)
      ? 'PARTIALLY_PAID'
      : 'POSTED'
  await tx.supplierInvoice.update({
    where: { id: invoice.id },
    data: { returnedAmount: newReturned, status: newStatus },
  })

  return tx.purchaseReturn.update({
    where: { id: ret.id },
    data: { status: 'POSTED', journalEntryId: entry.id },
    include: { items: { include: { product: { select: { code: true, name: true } } } } },
  })
}
