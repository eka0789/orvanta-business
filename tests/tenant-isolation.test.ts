/**
 * Cross-tenant security tests (master spec §4/§12):
 * Tenant A must not be able to read or mutate Tenant B's data through any service path.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { prisma } from '@/server/db'
import { buildFixtures, type Fixture } from './helpers'
import { applyMovement } from '@/server/services/stock-ledger'
import { postJournal, mapAccounts } from '@/server/services/journal'
import { BusinessError } from '@/server/errors'

let fx: Fixture

beforeAll(async () => {
  fx = await buildFixtures()
})

describe('Tenant isolation at service layer', () => {
  it('tenant B cannot move stock for tenant A product+warehouse', async () => {
    await expect(prisma.$transaction(async (tx) => {
      await applyMovement(tx, fx.tenantB, {
        warehouseId: fx.warehouseIdA, productId: fx.productIdA, qty: 10, unitCost: 1, type: 'OPENING',
      })
    })).rejects.toThrow(/not found in this tenant|Warehouse not found/)
  })

  it('tenant B cannot post journal using tenant A accounts', async () => {
    await expect(prisma.$transaction(async (tx) => {
      // B uses its own AR mapping but A's account ids directly
      await postJournal(tx, fx.tenantB, {
        date: new Date(), description: 'cross tenant attempt', sourceType: 'TEST',
        lines: [{ accountId: fx.acc.CASH, debit: 100 }, { accountId: fx.acc.REVENUE, credit: 100 }],
      })
    })).rejects.toThrow(/unknown\/inactive account/)
  })

  it('mapAccounts only returns tenant-scoped mappings', async () => {
    const a = await prisma.$transaction(async (tx) => mapAccounts(tx, fx.tenantA.tenantId, ['AR']))
    const b = await prisma.$transaction(async (tx) => mapAccounts(tx, fx.tenantB.tenantId, ['AR']))
    expect(a.AR).not.toBe(b.AR)
  })

  it('stock balances are namespaced by tenant (same product code, separate rows)', async () => {
    await prisma.$transaction(async (tx) => {
      await applyMovement(tx, fx.tenantA, { warehouseId: fx.warehouseIdA, productId: fx.productIdA, qty: 10, unitCost: 50, type: 'OPENING' })
      await applyMovement(tx, fx.tenantB, { warehouseId: fx.warehouseIdB, productId: fx.productIdB, qty: 7, unitCost: 80, type: 'OPENING' })
    })
    const aBal = await prisma.stockBalance.findUnique({
      where: { tenantId_warehouseId_productId: { tenantId: fx.tenantA.tenantId, warehouseId: fx.warehouseIdA, productId: fx.productIdA } },
    })
    const bBal = await prisma.stockBalance.findUnique({
      where: { tenantId_warehouseId_productId: { tenantId: fx.tenantB.tenantId, warehouseId: fx.warehouseIdB, productId: fx.productIdB } },
    })
    expect(aBal!.qtyOnHand.toFixed(2)).toBe('10.00')
    expect(bBal!.qtyOnHand.toFixed(2)).toBe('7.00')
    // B cannot even see A's balance rows via tenant filter
    const bViewOfA = await prisma.stockBalance.findMany({ where: { tenantId: fx.tenantB.tenantId, warehouseId: fx.warehouseIdA } })
    expect(bViewOfA).toHaveLength(0)
  })

  it('BusinessError carries machine-readable codes for API mapping', () => {
    const e = new BusinessError('BUSINESS_RULE', 'x')
    expect(e.code).toBe('BUSINESS_RULE')
  })
})
