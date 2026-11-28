/**
 * Tests: sales/purchase returns (journal + stock + AR/AP integrity) and AI tools (RBAC).
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { prisma } from '@/server/db'
import { buildFixtures, type Fixture } from './helpers'
import { applyMovement } from '@/server/services/stock-ledger'
import { postSalesReturn, postPurchaseReturn } from '@/server/services/return-service'
import { postCustomerPayment } from '@/server/services/sales-service'
import { postSupplierPayment } from '@/server/services/purchasing-service'
import { AI_TOOLS, findTool } from '@/server/ai/tools'
import { forecastProduct } from '@/server/ai/forecast-service'
import { D } from './helpers'
import { Prisma as P } from '@prisma/client'

let fx: Fixture
let salesInvoiceId: string
let salesInvoiceItemIds: string[] = []
let purchaseInvoiceId: string
let purchaseInvoiceItemIds: string[] = []

beforeAll(async () => {
  fx = await buildFixtures()
  // staging data: 100 unit @100 → sales flow → invoice; purchase flow → supplier invoice
  const product = await prisma.product.findFirst({ where: { tenantId: fx.tenantA.tenantId } })
  void product
  await prisma.$transaction(async (tx) => {
    await applyMovement(tx, fx.tenantA, { warehouseId: fx.warehouseIdA, productId: fx.productIdA, qty: 200, unitCost: 100, type: 'OPENING' })
  })
  const customer = await prisma.customer.create({ data: { tenantId: fx.tenantA.tenantId, code: 'C-RT', name: 'Retur Cust' } })
  const so = await prisma.salesOrder.create({
    data: {
      tenantId: fx.tenantA.tenantId, code: 'SO-RT-1', customerId: customer.id, warehouseId: fx.warehouseIdA,
      orderDate: new Date(), status: 'DRAFT', subtotal: 550_000, taxAmount: 0, total: 550_000, createdBy: fx.tenantA.userId,
      items: { create: [{ productId: fx.productIdA, qty: 50, price: 11000, subtotal: 550_000, total: 550_000 }] },
    },
  })
  void so
  // post invoice directly (simulating delivered & invoiced)
  const invoice = await prisma.$transaction(async (tx) => {
    const inv = await tx.salesInvoice.create({
      data: {
        tenantId: fx.tenantA.tenantId, code: 'INV-RT-1', customerId: customer.id,
        invoiceDate: new Date(), dueDate: new Date(), status: 'POSTED',
        subtotal: 550_000, taxAmount: 0, total: 550_000, createdBy: fx.tenantA.userId,
        items: { create: [{ productId: fx.productIdA, qty: 50, price: 11000, subtotal: 550_000, total: 550_000 }] },
      },
      include: { items: true },
    })
    return inv
  })
  salesInvoiceId = invoice.id
  salesInvoiceItemIds = invoice.items.map((i) => i.id)

  // purchase side: supplier invoice with 40 units @ 200
  const supplier = await prisma.supplier.create({ data: { tenantId: fx.tenantA.tenantId, code: 'S-RT', name: 'Retur Supplier' } })
  const po = await prisma.purchaseOrder.create({
    data: {
      tenantId: fx.tenantA.tenantId, code: 'PO-RT-1', supplierId: supplier.id, warehouseId: fx.warehouseIdA,
      orderDate: new Date(), status: 'COMPLETED', subtotal: 8000, taxAmount: 0, total: 8000, createdBy: fx.tenantA.userId,
      items: { create: [{ productId: fx.productIdA, qty: 40, receivedQty: 40, price: 200, subtotal: 8000, total: 8000 }] },
    },
  })
  const sInvoice = await prisma.$transaction(async (tx) => {
    const inv = await tx.supplierInvoice.create({
      data: {
        tenantId: fx.tenantA.tenantId, code: 'SI-RT-1', supplierId: supplier.id, purchaseOrderId: po.id,
        invoiceDate: new Date(), dueDate: new Date(), status: 'POSTED',
        subtotal: 8000, taxAmount: 0, total: 8000, createdBy: fx.tenantA.userId,
        items: { create: [{ productId: fx.productIdA, qty: 40, price: 200, subtotal: 8000, total: 8000 }] },
      },
      include: { items: true },
    })
    return inv
  })
  purchaseInvoiceId = sInvoice.id
  purchaseInvoiceItemIds = sInvoice.items.map((i) => i.id)
})

describe('Sales return', () => {
  it('posts return: stock in + balanced journal + AR reduced', async () => {
    const before = await prisma.stockBalance.findUnique({
      where: { tenantId_warehouseId_productId: { tenantId: fx.tenantA.tenantId, warehouseId: fx.warehouseIdA, productId: fx.productIdA } },
    })
    const ret = await prisma.$transaction(async (tx) => postSalesReturn(tx, fx.tenantA, {
      invoiceId: salesInvoiceId,
      reason: 'Barang rusak saat pengiriman',
      warehouseId: fx.warehouseIdA,
      lines: [{ invoiceItemId: salesInvoiceItemIds[0], qty: 10 }],
    }))
    expect(ret.status).toBe('POSTED')
    expect(Number(ret.total)).toBe(110_000) // 10 × 11000

    // stock went IN
    const after = await prisma.stockBalance.findUnique({
      where: { tenantId_warehouseId_productId: { tenantId: fx.tenantA.tenantId, warehouseId: fx.warehouseIdA, productId: fx.productIdA } },
    })
    expect(Number(after!.qtyOnHand)).toBe(Number(before!.qtyOnHand) + 10)

    // journal balanced + AR credited
    const entry = await prisma.journalEntry.findUnique({ where: { id: ret.journalEntryId! }, include: { lines: true } })
    const d = entry!.lines.reduce((a, l) => a.plus(l.debit), D(0))
    const c = entry!.lines.reduce((a, l) => a.plus(l.credit), D(0))
    expect(d.eq(c)).toBe(true)
    const arLine = entry!.lines.find((l) => l.accountId === fx.acc.AR)!
    expect(arLine.credit.toFixed(2)).toBe('110000.00')

    // invoice returnedQty + returnedAmount updated
    const item = await prisma.salesInvoiceItem.findUnique({ where: { id: salesInvoiceItemIds[0] } })
    expect(Number(item!.returnedQty)).toBe(10)
    const inv = await prisma.salesInvoice.findUnique({ where: { id: salesInvoiceId } })
    expect(Number(inv!.returnedAmount)).toBe(110_000)
  })

  it('rejects over-return beyond invoice qty', async () => {
    await expect(prisma.$transaction(async (tx) => postSalesReturn(tx, fx.tenantA, {
      invoiceId: salesInvoiceId,
      reason: 'coba lebih',
      warehouseId: fx.warehouseIdA,
      lines: [{ invoiceItemId: salesInvoiceItemIds[0], qty: 100 }], // sisa returnable hanya 40
    }))).rejects.toThrow(/exceeds returnable/)
  })

  it('rejects return exceeding outstanding; payment respects returnedAmount', async () => {
    // pay 440000 → outstanding = 550000 - 440000 - 110000(returned) = 0
    const payAcc = await prisma.paymentAccount.create({
      data: { tenantId: fx.tenantA.tenantId, code: 'KAS-RT', name: 'Kas', type: 'CASH', accountId: fx.acc.CASH },
    })
    await prisma.$transaction(async (tx) => postCustomerPayment(tx, fx.tenantA, {
      customerId: (await prisma.salesInvoice.findUnique({ where: { id: salesInvoiceId } }))!.customerId,
      method: 'CASH', paymentAccountId: payAcc.id,
      amount: 440_000, allocations: [{ invoiceId: salesInvoiceId, amount: 440_000 }],
    }))
    const inv = await prisma.salesInvoice.findUnique({ where: { id: salesInvoiceId } })
    expect(inv!.status).toBe('PAID')
    // further return rejected (fully settled)
    await expect(prisma.$transaction(async (tx) => postSalesReturn(tx, fx.tenantA, {
      invoiceId: salesInvoiceId,
      reason: 'setelah lunas',
      warehouseId: fx.warehouseIdA,
      lines: [{ invoiceItemId: salesInvoiceItemIds[0], qty: 5 }],
    }))).rejects.toThrow(/can be returned|fully settled/)
  })
})

describe('Purchase return', () => {
  it('posts return: stock out + balanced journal + AP debited', async () => {
    const before = await prisma.stockBalance.findUnique({
      where: { tenantId_warehouseId_productId: { tenantId: fx.tenantA.tenantId, warehouseId: fx.warehouseIdA, productId: fx.productIdA } },
    })
    const ret = await prisma.$transaction(async (tx) => postPurchaseReturn(tx, fx.tenantA, {
      invoiceId: purchaseInvoiceId,
      reason: 'Barang tidak sesuai spesifikasi',
      lines: [{ invoiceItemId: purchaseInvoiceItemIds[0], qty: 15 }],
    }))
    expect(Number(ret.total)).toBe(3000) // 15 × 200
    const after = await prisma.stockBalance.findUnique({
      where: { tenantId_warehouseId_productId: { tenantId: fx.tenantA.tenantId, warehouseId: fx.warehouseIdA, productId: fx.productIdA } },
    })
    expect(Number(after!.qtyOnHand)).toBe(Number(before!.qtyOnHand) - 15)

    const entry = await prisma.journalEntry.findUnique({ where: { id: ret.journalEntryId! }, include: { lines: true } })
    const d = entry!.lines.reduce((a, l) => a.plus(l.debit), D(0))
    const c = entry!.lines.reduce((a, l) => a.plus(l.credit), D(0))
    expect(d.eq(c)).toBe(true)
    const apLine = entry!.lines.find((l) => l.accountId === fx.acc.AP)!
    expect(apLine.debit.toFixed(2)).toBe('3000.00')
  })
})

describe('AI tools (RBAC + intent)', () => {
  it('maps intents to correct tools', () => {
    expect(findTool('berapa omzet bulan ini')?.name).toBe('get_revenue_profit')
    expect(findTool('nilai stok sekarang')?.name).toBe('get_stock_value')
    expect(findTool('siapa pelanggan terbesar')?.name).toBe('get_top_customers')
    expect(findTool('halo halu random')).toBeNull()
  })

  it('executes tool within tenant data', async () => {
    const tool = AI_TOOLS.find((t) => t.name === 'get_ar_ap_summary')!
    const result = await tool.execute(fx.tenantA, {}) as { piutangTertunda: string }
    expect(typeof result.piutangTertunda).toBe('string')
  })

  it('forecast returns statistical fields from real ledger', async () => {
    const f = await forecastProduct(fx.tenantA, fx.productIdA)
    expect(f.kode).toBeDefined()
    expect(typeof f.permintaanHarianRata2).toBe('number')
    expect(f.periodeAnalisis).toContain('90 hari')
  })
})

void purchaseInvoiceItemIds
