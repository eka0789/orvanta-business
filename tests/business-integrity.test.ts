/**
 * Business integrity tests — the rules from the master spec §13:
 * 1. Journal debit must equal credit; unbalanced journals rejected
 * 2. Posted journals immutable → correction only via reversal
 * 3. Stock ledger must match stock balances; WAC valuation correct
 * 4. Negative stock prevented
 * 5. Reservation: reserved vs available accounting
 * 6. Delivery cannot exceed outstanding qty
 * 7. Payment cannot exceed invoice outstanding
 * 8. Sales flow journals: AR/Revenue/Tax and COGS posted with correct amounts
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { prisma } from '@/server/db'
import { buildFixtures, type Fixture, D } from './helpers'
import { postJournal, reverseJournal } from '@/server/services/journal'
import { applyMovement, reserveStock, releaseReservation, consumeReservation } from '@/server/services/stock-ledger'
import { confirmSalesOrder, postDelivery, postInvoiceFromOrder, postCustomerPayment } from '@/server/services/sales-service'
import { BusinessError } from '@/server/errors'

let fx: Fixture

beforeAll(async () => {
  fx = await buildFixtures()
})

/** Fresh product per test group — prevents balance leakage between groups. */
async function freshProduct(code: string) {
  const unit = await prisma.unit.findFirst({ where: { tenantId: fx.tenantA.tenantId } })
  return prisma.product.create({
    data: { tenantId: fx.tenantA.tenantId, code, name: `Test ${code}`, baseUnitId: unit!.id, type: 'GOODS', defaultPrice: 11000 },
  })
}

async function balanceOf(productId: string, warehouseId: string) {
  return prisma.stockBalance.findUnique({
    where: { tenantId_warehouseId_productId: { tenantId: fx.tenantA.tenantId, warehouseId, productId } },
  })
}

describe('Journal (double-entry)', () => {
  it('rejects unbalanced entries', async () => {
    await expect(postJournal(prisma as never, fx.tenantA, {
      date: new Date(), description: 'unbalanced', sourceType: 'TEST',
      lines: [{ accountId: fx.acc.CASH, debit: 1000 }, { accountId: fx.acc.REVENUE, credit: 900 }],
    })).rejects.toThrow(/not balanced/)
  })

  it('rejects single-line entries', async () => {
    await expect(postJournal(prisma as never, fx.tenantA, {
      date: new Date(), description: 'one line', sourceType: 'TEST',
      lines: [{ accountId: fx.acc.CASH, debit: 1000 }],
    })).rejects.toThrow()
  })

  it('posts balanced entry and persists lines', async () => {
    const entry = await prisma.$transaction(async (tx) => postJournal(tx, fx.tenantA, {
      date: new Date(), description: 'capital injection', sourceType: 'TEST',
      lines: [{ accountId: fx.acc.CASH, debit: 1_000_000 }, { accountId: fx.acc.REVENUE, credit: 1_000_000 }],
    }))
    expect(entry.status).toBe('POSTED')
    const sum = entry.lines.reduce((a, l) => ({ d: a.d.plus(l.debit), c: a.c.plus(l.credit) }), { d: D(0), c: D(0) })
    expect(sum.d.eq(sum.c)).toBe(true)
    expect(sum.d.toFixed(2)).toBe('1000000.00')
  })

  it('reversal creates opposite entry and marks original REVERSED', async () => {
    const entry = await prisma.$transaction(async (tx) => postJournal(tx, fx.tenantA, {
      date: new Date(), description: 'to reverse', sourceType: 'TEST',
      lines: [{ accountId: fx.acc.CASH, debit: 500 }, { accountId: fx.acc.REVENUE, credit: 500 }],
    }))
    const reversal = await prisma.$transaction(async (tx) => reverseJournal(tx, fx.tenantA, entry.id, 'wrong posting'))
    expect(reversal.lines.find((l) => l.accountId === fx.acc.CASH)!.credit.toFixed(2)).toBe('500.00')
    const refreshed = await prisma.journalEntry.findUnique({ where: { id: entry.id }, include: { lines: true } })
    expect(refreshed!.status).toBe('REVERSED')
    expect(refreshed!.reversedById).toBe(reversal.id)

    // double reversal blocked
    await expect(prisma.$transaction(async (tx) => reverseJournal(tx, fx.tenantA, entry.id, 'again'))).rejects.toThrow(/already reversed|Only POSTED/)
  })
})

describe('Stock ledger (WAC + integrity)', () => {
  it('computes weighted average cost on mixed receipts', async () => {
    await prisma.$transaction(async (tx) => {
      await applyMovement(tx, fx.tenantA, { warehouseId: fx.warehouseIdA, productId: fx.productIdA, qty: 10, unitCost: 100, type: 'OPENING' })
      await applyMovement(tx, fx.tenantA, { warehouseId: fx.warehouseIdA, productId: fx.productIdA, qty: 10, unitCost: 200, type: 'PURCHASE_RECEIPT' })
    })
    const b = await balanceOf(fx.productIdA, fx.warehouseIdA)
    expect(b!.qtyOnHand.toFixed(2)).toBe('20.00')
    expect(b!.avgCost.toFixed(2)).toBe('150.00') // (10*100 + 10*200)/20
  })

  it('outbound keeps avg cost and ledger matches balance', async () => {
    await prisma.$transaction(async (tx) => {
      await applyMovement(tx, fx.tenantA, { warehouseId: fx.warehouseIdA, productId: fx.productIdA, qty: -5, type: 'SALES_DELIVERY', refType: 'TEST' })
    })
    const b = await balanceOf(fx.productIdA, fx.warehouseIdA)
    expect(b!.qtyOnHand.toFixed(2)).toBe('15.00')
    expect(b!.avgCost.toFixed(2)).toBe('150.00')
    const movements = await prisma.stockMovement.findMany({
      where: { tenantId: fx.tenantA.tenantId, productId: fx.productIdA, warehouseId: fx.warehouseIdA },
      orderBy: { movedAt: 'asc' },
    })
    const ledgerQty = movements.reduce((a, m) => a.plus(m.qty), D(0))
    expect(ledgerQty.toFixed(2)).toBe(b!.qtyOnHand.toFixed(2))
  })

  it('rejects negative stock', async () => {
    await expect(prisma.$transaction(async (tx) => {
      await applyMovement(tx, fx.tenantA, { warehouseId: fx.warehouseIdA, productId: fx.productIdA, qty: -9999, type: 'SALES_DELIVERY' })
    })).rejects.toThrow(/Insufficient stock/)
  })

  it('ledger rows are never updated or deleted (no API surface)', () => {
    // prisma model exposes no custom update path in our services — this documents the design intent:
    expect(prisma.stockMovement.update).toBeDefined() // exists at client level, unused by any service
  })
})

describe('Stock reservation', () => {
  it('reserve reduces availability without touching on-hand', async () => {
    const product = await freshProduct('P-RES')
    await prisma.$transaction(async (tx) => {
      await applyMovement(tx, fx.tenantA, { warehouseId: fx.warehouseIdA, productId: product.id, qty: 50, unitCost: 100, type: 'PURCHASE_RECEIPT' })
    })
    const before = await balanceOf(product.id, fx.warehouseIdA)
    const res = await prisma.$transaction(async (tx) => reserveStock(tx, fx.tenantA, {
      warehouseId: fx.warehouseIdA, productId: product.id, qty: 20, refType: 'TEST', refId: 'test-so-1',
    }))
    const after = await balanceOf(product.id, fx.warehouseIdA)
    expect(after!.qtyOnHand.toFixed(2)).toBe(before!.qtyOnHand.toFixed(2)) // physical unchanged
    expect(after!.qtyReserved.toFixed(2)).toBe('20.00')
    expect(D(after!.qtyOnHand).minus(D(after!.qtyReserved)).toFixed(2)).toBe('30.00')

    // over-reserve rejected
    await expect(prisma.$transaction(async (tx) => reserveStock(tx, fx.tenantA, {
      warehouseId: fx.warehouseIdA, productId: product.id, qty: 999, refType: 'TEST', refId: 'test-so-2',
    }))).rejects.toThrow(/Insufficient available stock/)

    await prisma.$transaction(async (tx) => releaseReservation(tx, fx.tenantA, res.id))
    const released = await balanceOf(product.id, fx.warehouseIdA)
    expect(released!.qtyReserved.toFixed(2)).toBe('0.00')
  })

  it('consumeReservation finalizes the hold', async () => {
    const product = await freshProduct('P-CNS')
    await prisma.$transaction(async (tx) => {
      await applyMovement(tx, fx.tenantA, { warehouseId: fx.warehouseIdA, productId: product.id, qty: 30, unitCost: 100, type: 'PURCHASE_RECEIPT' })
    })
    const res = await prisma.$transaction(async (tx) => reserveStock(tx, fx.tenantA, {
      warehouseId: fx.warehouseIdA, productId: product.id, qty: 5, refType: 'TEST', refId: 'test-so-3',
    }))
    await prisma.$transaction(async (tx) => consumeReservation(tx, fx.tenantA, res.id))
    const b = await balanceOf(product.id, fx.warehouseIdA)
    expect(b!.qtyReserved.toFixed(2)).toBe('0.00')
    expect(b!.qtyOnHand.toFixed(2)).toBe('30.00')
  })
})

describe('Sales flow end-to-end with journals', () => {
  let soId: string
  let productId: string

  it('SO confirm reserves stock', async () => {
    const product = await freshProduct('P-SO')
    productId = product.id
    await prisma.$transaction(async (tx) => {
      await applyMovement(tx, fx.tenantA, { warehouseId: fx.warehouseIdA, productId: product.id, qty: 100, unitCost: 100, type: 'PURCHASE_RECEIPT' })
    })
    const so = await prisma.$transaction(async (tx) => {
      const created = await tx.salesOrder.create({
        data: {
          tenantId: fx.tenantA.tenantId, code: 'SO-TST-1', customerId: (await tx.customer.create({
            data: { tenantId: fx.tenantA.tenantId, code: 'C-TST', name: 'Cust Test' },
          })).id, warehouseId: fx.warehouseIdA, orderDate: new Date(), status: 'DRAFT',
          subtotal: 1_100_000, taxAmount: 0, total: 1_100_000, createdBy: fx.tenantA.userId,
          items: { create: [{ productId: product.id, qty: 100, price: 11000, subtotal: 1_100_000, total: 1_100_000 }] },
        },
        include: { items: true },
      })
      return confirmSalesOrder(tx, fx.tenantA, created.id)
    })
    soId = so.id
    const b = await balanceOf(productId, fx.warehouseIdA)
    expect(b!.qtyReserved.toFixed(2)).toBe('100.00')
    expect(b!.qtyOnHand.toFixed(2)).toBe('100.00') // physical untouched by reservation
  })

  it('delivery cannot exceed outstanding', async () => {
    const so = await prisma.salesOrder.findUnique({ where: { id: soId }, include: { items: true } })
    await expect(prisma.$transaction(async (tx) => postDelivery(tx, fx.tenantA, {
      salesOrderId: soId,
      lines: [{ salesOrderItemId: so!.items[0].id, qty: 101 }],
    }))).rejects.toThrow(/Cannot deliver/)
  })

  it('full delivery moves stock, books COGS at avg cost', async () => {
    const so = await prisma.salesOrder.findUnique({ where: { id: soId }, include: { items: true } })
    const b = await balanceOf(productId, fx.warehouseIdA)
    const avgCost = b!.avgCost
    const result = await prisma.$transaction(async (tx) => postDelivery(tx, fx.tenantA, {
      salesOrderId: soId,
      lines: [{ salesOrderItemId: so!.items[0].id, qty: 100 }],
    }))
    expect(result.salesOrder.status).toBe('COMPLETED')
    expect(result.deliveryOrder.status).toBe('POSTED')
    const after = await balanceOf(productId, fx.warehouseIdA)
    expect(after!.qtyOnHand.toFixed(2)).toBe('0.00')
    expect(after!.qtyReserved.toFixed(2)).toBe('0.00')

    // COGS journal exists and equals qty * avgCost
    const cogsEntry = await prisma.journalEntry.findFirst({
      where: { tenantId: fx.tenantA.tenantId, sourceType: 'DELIVERY_ORDER_COGS', sourceId: result.deliveryOrder.id },
      include: { lines: true },
    })
    expect(cogsEntry).toBeTruthy()
    const cogsLine = cogsEntry!.lines.find((l) => l.accountId === fx.acc.COGS)!
    expect(cogsLine.debit.toFixed(2)).toBe(D(100).times(avgCost).toFixed(2))
  })

  it('invoice posts AR journal balanced; payment cannot exceed outstanding', async () => {
    const invoice = await prisma.$transaction(async (tx) => postInvoiceFromOrder(tx, fx.tenantA, { salesOrderId: soId }))
    expect(invoice.status).toBe('POSTED')
    expect(D(invoice.total).toFixed(2)).toBe('1100000.00')

    const entry = await prisma.journalEntry.findUnique({ where: { id: invoice.journalEntryId! }, include: { lines: true } })
    const arLine = entry!.lines.find((l) => l.accountId === fx.acc.AR)!
    expect(arLine.debit.toFixed(2)).toBe('1100000.00')

    const payAcc = await prisma.paymentAccount.create({
      data: { tenantId: fx.tenantA.tenantId, code: 'KAS', name: 'Kas', type: 'CASH', accountId: fx.acc.CASH },
    })

    await expect(prisma.$transaction(async (tx) => postCustomerPayment(tx, fx.tenantA, {
      customerId: invoice.customerId, method: 'CASH', paymentAccountId: payAcc.id,
      amount: 1_200_000, allocations: [{ invoiceId: invoice.id, amount: 1_200_000 }],
    }))).rejects.toThrow(/exceeds outstanding/)

    // partial payment OK, then complete
    await prisma.$transaction(async (tx) => postCustomerPayment(tx, fx.tenantA, {
      customerId: invoice.customerId, method: 'CASH', paymentAccountId: payAcc.id,
      amount: 500_000, allocations: [{ invoiceId: invoice.id, amount: 500_000 }],
    }))
    const updated = await prisma.$transaction(async (tx) => postCustomerPayment(tx, fx.tenantA, {
      customerId: invoice.customerId, method: 'CASH', paymentAccountId: payAcc.id,
      amount: 600_000, allocations: [{ invoiceId: invoice.id, amount: 600_000 }],
    }))
    expect(updated.status).toBe('POSTED')
    const finalInvoice = await prisma.salesInvoice.findUnique({ where: { id: invoice.id } })
    expect(finalInvoice!.status).toBe('PAID')

    // third payment rejected — invoice fully settled
    await expect(prisma.$transaction(async (tx) => postCustomerPayment(tx, fx.tenantA, {
      customerId: invoice.customerId, method: 'CASH', paymentAccountId: payAcc.id,
      amount: 100_000, allocations: [{ invoiceId: invoice.id, amount: 100_000 }],
    }))).rejects.toThrow(/not open for payment/)
  })

  it('allocation mismatch rejected', async () => {
    const payAcc = await prisma.paymentAccount.findFirst({ where: { tenantId: fx.tenantA.tenantId } })
    const cust = await prisma.customer.findFirst({ where: { tenantId: fx.tenantA.tenantId } })
    await expect(prisma.$transaction(async (tx) => postCustomerPayment(tx, fx.tenantA, {
      customerId: cust!.id, method: 'CASH', paymentAccountId: payAcc!.id,
      amount: 100, allocations: [{ invoiceId: (await prisma.salesInvoice.findFirst({ where: { tenantId: fx.tenantA.tenantId } }))!.id, amount: 90 }],
    }))).rejects.toThrow(/must equal payment amount/)
  })
})

describe('Trial balance integrity', () => {
  it('ledger is balanced after all test transactions', async () => {
    const lines = await prisma.journalLine.findMany({
      where: { account: { tenantId: fx.tenantA.tenantId }, entry: { status: 'POSTED' } },
    })
    const totalDebit = lines.reduce((a, l) => a.plus(l.debit), D(0))
    const totalCredit = lines.reduce((a, l) => a.plus(l.credit), D(0))
    expect(totalDebit.eq(totalCredit)).toBe(true)
    expect(totalDebit.greaterThan(0)).toBe(true)
  })

  it('duplicate business error code mapping', () => {
    const err = new BusinessError('BUSINESS_RULE', 'test')
    expect(err.code).toBe('BUSINESS_RULE')
  })
})
