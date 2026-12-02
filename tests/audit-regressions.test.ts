/**
 * Regression tests for all security, accounting, inventory, approval, HR, dashboard, AI, and export audit fixes.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { NextRequest } from 'next/server'
import { jwtVerify } from 'jose'
import { prisma } from '@/server/db'
import { buildFixtures, type Fixture, D } from './helpers'
import { createMfaChallenge, verifyMfaChallenge, getJwtSecret } from '@/server/auth/session'
import { getEntitlement } from '@/server/auth/entitlement'
import { postJournal, reverseJournal } from '@/server/services/journal'
import { trialBalance, profitAndLoss, cashFlow, apAging } from '@/server/services/finance-service'
import { closeReconciliation } from '@/server/services/bank-recon-service'
import { confirmSalesOrder, postDelivery, postInvoiceFromOrder, postCustomerPayment } from '@/server/services/sales-service'
import { createOrderFromRequest, postGoodsReceipt, postSupplierInvoiceFromOrder, postSupplierPayment } from '@/server/services/purchasing-service'
import { postSalesReturn, postPurchaseReturn } from '@/server/services/return-service'
import { applyMovement, reserveStock } from '@/server/services/stock-ledger'
import { submitForApproval, decideApproval } from '@/server/services/approval-service'
import { generatePayroll, postPayroll, runDepreciation } from '@/server/services/hr-service'
import { dashboardSummary, resolveRange } from '@/server/services/dashboard-service'
import { forecastProduct } from '@/server/ai/forecast-service'
import { extractToolArgs } from '@/server/ai/chat-service'
import { withIdempotency } from '@/server/api'
import { sanitizeSpreadsheetCell } from '@/lib/export-csv'
import { BusinessError } from '@/server/errors'

let fx: Fixture

beforeAll(async () => {
  fx = await buildFixtures()
})

describe('Auth & Entitlement regressions', () => {
  it('separates MFA challenge audience from session audience and enforces production secret', async () => {
    const challenge = await createMfaChallenge(fx.tenantA.userId)
    await expect(verifyMfaChallenge(challenge)).resolves.toEqual({ uid: fx.tenantA.userId, tid: undefined })
    await expect(
      jwtVerify(challenge, getJwtSecret(), { audience: 'businessos:session', algorithms: ['HS256'] }),
    ).rejects.toThrow()

    const prevEnv = process.env.NODE_ENV
    const prevSecret = process.env.AUTH_SECRET
    try {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = 'production'
      delete process.env.AUTH_SECRET
      expect(() => getJwtSecret()).toThrow(/AUTH_SECRET/)
    } finally {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = prevEnv
      process.env.AUTH_SECRET = prevSecret
    }
  })

  it('revokes features & quota when subscription is expired or cancelled', async () => {
    const plan = await prisma.subscriptionPlan.create({
      data: {
        code: 'PRO_TEST', name: 'Pro Test', maxUsers: 50, maxBranches: 10,
        aiQuotaMonthly: 1000, featuresJson: JSON.stringify(['*']), priceMonthly: 1000,
      },
    })
    await prisma.subscription.create({
      data: {
        tenantId: fx.tenantA.tenantId, planId: plan.id, status: 'EXPIRED',
        currentPeriodEnd: new Date(Date.now() - 86400_000),
      },
    })
    const ent = await getEntitlement(fx.tenantA.tenantId)
    expect(ent.features).toEqual([])
    expect(ent.aiQuotaMonthly).toBe(0)
    expect(ent.maxUsers).toBe(0)
  })
})

describe('Accounting, Reversals & Consolidation regressions', () => {
  it('rejects negative debit/credit journal lines and populates companyId across reversals', async () => {
    await expect(
      prisma.$transaction((tx) => postJournal(tx, fx.tenantA, {
        date: new Date(), description: 'neg debit', sourceType: 'TEST',
        lines: [{ accountId: fx.acc.CASH, debit: -100 }, { accountId: fx.acc.REVENUE, credit: -100 }],
      })),
    ).rejects.toThrow(/non-negative/)

    const company = await prisma.company.create({
      data: { tenantId: fx.tenantA.tenantId, legalName: 'PT Regresi Utama' },
    })

    const entry = await prisma.$transaction((tx) => postJournal(tx, fx.tenantA, {
      date: new Date(), description: 'rev test', sourceType: 'TEST',
      lines: [{ accountId: fx.acc.CASH, debit: 50_000 }, { accountId: fx.acc.REVENUE, credit: 50_000 }],
    }))
    expect(entry.companyId).toBe(company.id)

    const rev = await prisma.$transaction((tx) => reverseJournal(tx, fx.tenantA, entry.id, 'koreksi'))
    expect(rev.companyId).toBe(company.id)

    const now = new Date()
    const from = new Date(now.getFullYear(), now.getMonth(), 1)
    const to = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59)

    const pl = await profitAndLoss(fx.tenantA, from, to)
    expect(pl.revenue).toBe('0.00')
    expect(pl.netProfit).toBe('0.00')

    const cf = await cashFlow(fx.tenantA, from, to)
    expect(cf.net).toBe('0.00')

    const tb = await trialBalance(fx.tenantA, to)
    const cashRow = tb.rows.find((r) => r.code === '1-1000')
    expect(cashRow?.balance).toBe('0.00')

    const payAcc = await prisma.paymentAccount.create({
      data: { tenantId: fx.tenantA.tenantId, code: 'KAS-REG', name: 'Kas Reg', type: 'CASH', accountId: fx.acc.CASH },
    })
    const recon = await prisma.bankReconciliation.create({
      data: {
        tenantId: fx.tenantA.tenantId, paymentAccountId: payAcc.id,
        statementDate: to, closingBalance: 0, createdBy: fx.tenantA.userId,
        lines: { create: [{ date: now, description: 'net', amount: 0, matched: true }] },
      },
    })
    const closed = await prisma.$transaction((tx) => closeReconciliation(tx, fx.tenantA, recon.id))
    expect(closed.status).toBe('RECONCILED')
  })

  it('retains inactive accounts with history in trialBalance and deducts returnedAmount in apAging', async () => {
    const tempAcc = await prisma.account.create({
      data: { tenantId: fx.tenantA.tenantId, code: '5-9999', name: 'Akun Lama', type: 'EXPENSE', isActive: true },
    })
    await prisma.$transaction((tx) => postJournal(tx, fx.tenantA, {
      date: new Date(), description: 'hist', sourceType: 'TEST',
      lines: [{ accountId: tempAcc.id, debit: 1000 }, { accountId: fx.acc.CASH, credit: 1000 }],
    }))
    await prisma.account.update({ where: { id: tempAcc.id }, data: { isActive: false } })
    const tb = await trialBalance(fx.tenantA, new Date(Date.now() + 60_000))
    expect(tb.rows.some((r) => r.code === '5-9999')).toBe(true)

    const sup = await prisma.supplier.create({ data: { tenantId: fx.tenantA.tenantId, code: 'SUP-AP', name: 'Sup AP' } })
    await prisma.supplierInvoice.create({
      data: {
        tenantId: fx.tenantA.tenantId, code: 'SI-AP-1', supplierId: sup.id,
        invoiceDate: new Date(), dueDate: new Date(), status: 'POSTED',
        subtotal: 1000, total: 1000, paidAmount: 200, returnedAmount: 300, createdBy: fx.tenantA.userId,
      },
    })
    const aging = await apAging(fx.tenantA, new Date(Date.now() + 60_000))
    expect(aging.suppliers.find((s) => s.code === 'SUP-AP')?.total).toBe('500.00')
  })
})

describe('Sales, Purchasing, Returns & Stock Ledger regressions', () => {
  it('prevents double-invoicing, duplicate delivery/receipt/return lines, handles SERVICE items, creditLimit, and cross-customer/warehouse IDOR', async () => {
    const unit = await prisma.unit.findFirst({ where: { tenantId: fx.tenantA.tenantId } })
    const goods = await prisma.product.create({
      data: { tenantId: fx.tenantA.tenantId, code: 'P-REG-G', name: 'Goods', baseUnitId: unit!.id, type: 'GOODS', defaultPrice: 1000 },
    })
    const service = await prisma.product.create({
      data: { tenantId: fx.tenantA.tenantId, code: 'P-REG-S', name: 'Service', baseUnitId: unit!.id, type: 'SERVICE', defaultPrice: 500 },
    })
    await prisma.$transaction((tx) => applyMovement(tx, fx.tenantA, {
      warehouseId: fx.warehouseIdA, productId: goods.id, qty: 20, unitCost: 400, type: 'OPENING',
    }))

    const cust1 = await prisma.customer.create({ data: { tenantId: fx.tenantA.tenantId, code: 'C-REG-1', name: 'Cust 1', creditLimit: 5000 } })
    const cust2 = await prisma.customer.create({ data: { tenantId: fx.tenantA.tenantId, code: 'C-REG-2', name: 'Cust 2', creditLimit: 0 } })

    // Credit limit check at confirmSalesOrder
    const bigSo = await prisma.salesOrder.create({
      data: {
        tenantId: fx.tenantA.tenantId, code: 'SO-LIM', customerId: cust1.id, warehouseId: fx.warehouseIdA,
        orderDate: new Date(), status: 'DRAFT', paymentType: 'CREDIT', subtotal: 6000, total: 6000, createdBy: fx.tenantA.userId,
        items: { create: [{ productId: goods.id, qty: 6, price: 1000, subtotal: 6000, total: 6000 }] },
      },
    })
    await expect(prisma.$transaction((tx) => confirmSalesOrder(tx, fx.tenantA, bigSo.id))).rejects.toThrow(/Credit limit/)

    // Mixed GOODS + SERVICE SO
    const so = await prisma.salesOrder.create({
      data: {
        tenantId: fx.tenantA.tenantId, code: 'SO-MIX', customerId: cust1.id, warehouseId: fx.warehouseIdA,
        orderDate: new Date(), status: 'DRAFT', paymentType: 'CREDIT', subtotal: 4500, total: 4500, createdBy: fx.tenantA.userId,
        items: {
          create: [
            { productId: goods.id, qty: 4, price: 1000, subtotal: 4000, total: 4000 },
            { productId: service.id, qty: 1, price: 500, subtotal: 500, total: 500 },
          ],
        },
      },
      include: { items: true },
    })
    await prisma.$transaction((tx) => confirmSalesOrder(tx, fx.tenantA, so.id))

    const goodsItem = so.items.find((i) => i.productId === goods.id)!
    const svcItem = so.items.find((i) => i.productId === service.id)!

    // Outbound movement cannot eat reserved stock (20 on hand - 4 reserved = 16 available; -17 rejected)
    await expect(
      prisma.$transaction((tx) => applyMovement(tx, fx.tenantA, {
        warehouseId: fx.warehouseIdA, productId: goods.id, qty: -17, type: 'ADJUSTMENT_OUT',
      })),
    ).rejects.toThrow(/unreserved/)

    // Duplicate delivery item ID rejected
    await expect(
      prisma.$transaction((tx) => postDelivery(tx, fx.tenantA, {
        salesOrderId: so.id,
        lines: [{ salesOrderItemId: goodsItem.id, qty: 2 }, { salesOrderItemId: goodsItem.id, qty: 2 }],
      })),
    ).rejects.toThrow(/Duplicate salesOrderItemId/)

    // Partial delivery + invoice 1
    await prisma.$transaction((tx) => postDelivery(tx, fx.tenantA, {
      salesOrderId: so.id,
      lines: [{ salesOrderItemId: goodsItem.id, qty: 2 }, { salesOrderItemId: svcItem.id, qty: 1 }],
    }))
    const inv1 = await prisma.$transaction((tx) => postInvoiceFromOrder(tx, fx.tenantA, { salesOrderId: so.id }))
    expect(D(inv1.total).toFixed(2)).toBe('2500.00')

    // Re-invoicing immediately without new delivery must fail
    await expect(prisma.$transaction((tx) => postInvoiceFromOrder(tx, fx.tenantA, { salesOrderId: so.id }))).rejects.toThrow(/Nothing uninvoiced/)

    // Second delivery + invoice 2 bills only remaining 2 goods
    const del2 = await prisma.$transaction((tx) => postDelivery(tx, fx.tenantA, {
      salesOrderId: so.id,
      lines: [{ salesOrderItemId: goodsItem.id, qty: 2 }],
    }))
    expect(del2.salesOrder.status).toBe('COMPLETED')
    const inv2 = await prisma.$transaction((tx) => postInvoiceFromOrder(tx, fx.tenantA, { salesOrderId: so.id }))
    expect(D(inv2.total).toFixed(2)).toBe('2000.00')

    // Cross-customer payment allocation rejected
    const payAcc = await prisma.paymentAccount.findFirst({ where: { tenantId: fx.tenantA.tenantId } })
    await expect(
      prisma.$transaction((tx) => postCustomerPayment(tx, fx.tenantA, {
        customerId: cust2.id, method: 'CASH', paymentAccountId: payAcc!.id,
        amount: 500, allocations: [{ invoiceId: inv2.id, amount: 500 }],
      })),
    ).rejects.toThrow(/does not belong to customer/)

    // Cross-tenant warehouseId in postSalesReturn rejected
    await expect(
      prisma.$transaction((tx) => postSalesReturn(tx, fx.tenantA, {
        invoiceId: inv2.id, reason: 'idor', warehouseId: fx.warehouseIdB,
        lines: [{ invoiceItemId: inv2.items[0].id, qty: 1 }],
      })),
    ).rejects.toThrow(/Warehouse not found/)

    // Duplicate invoiceItemId in postSalesReturn rejected
    await expect(
      prisma.$transaction((tx) => postSalesReturn(tx, fx.tenantA, {
        invoiceId: inv2.id, reason: 'dup', warehouseId: fx.warehouseIdA,
        lines: [{ invoiceItemId: inv2.items[0].id, qty: 1 }, { invoiceItemId: inv2.items[0].id, qty: 1 }],
      })),
    ).rejects.toThrow(/Duplicate invoiceItemId/)

    // Purchasing flow: PR -> createOrderFromRequest -> receipt (with SERVICE) -> invoice (no double bill) -> SERVICE return
    const branch = await prisma.branch.findFirst({ where: { tenantId: fx.tenantA.tenantId } })
    const sup = await prisma.supplier.findFirst({ where: { tenantId: fx.tenantA.tenantId } })
    const pr = await prisma.purchaseRequest.create({
      data: {
        tenantId: fx.tenantA.tenantId, code: 'PR-REG-1', branchId: branch!.id,
        requestDate: new Date(), status: 'APPROVED', requestedBy: fx.tenantA.userId,
        items: {
          create: [
            { productId: goods.id, qty: 3, estPrice: 400 },
            { productId: service.id, qty: 1, estPrice: 250 },
          ],
        },
      },
    })
    const po = await prisma.$transaction((tx) => createOrderFromRequest(tx, fx.tenantA, pr.id, sup!.id, fx.warehouseIdA))
    expect(D(po.total).toFixed(2)).toBe('1450.00')
    const prRefreshed = await prisma.purchaseRequest.findUnique({ where: { id: pr.id } })
    expect(prRefreshed?.status).toBe('CONVERTED')

    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { status: 'CONFIRMED' } })
    const poGoodsItem = po.items.find((i) => i.productId === goods.id)!
    const poSvcItem = po.items.find((i) => i.productId === service.id)!

    await expect(
      prisma.$transaction((tx) => postGoodsReceipt(tx, fx.tenantA, {
        purchaseOrderId: po.id,
        lines: [{ purchaseOrderItemId: poGoodsItem.id, qty: 1 }, { purchaseOrderItemId: poGoodsItem.id, qty: 1 }],
      })),
    ).rejects.toThrow(/Duplicate purchaseOrderItemId/)

    const gr = await prisma.$transaction((tx) => postGoodsReceipt(tx, fx.tenantA, {
      purchaseOrderId: po.id,
      lines: [{ purchaseOrderItemId: poGoodsItem.id, qty: 3 }, { purchaseOrderItemId: poSvcItem.id, qty: 1 }],
    }))
    expect(gr.purchaseOrder.status).toBe('COMPLETED')

    const si = await prisma.$transaction((tx) => postSupplierInvoiceFromOrder(tx, fx.tenantA, { purchaseOrderId: po.id }))
    expect(D(si.total).toFixed(2)).toBe('1450.00')
    await expect(prisma.$transaction((tx) => postSupplierInvoiceFromOrder(tx, fx.tenantA, { purchaseOrderId: po.id }))).rejects.toThrow(/Nothing uninvoiced/)

    // SERVICE purchase return works without applyMovement or 0-inventory journal line error
    const siSvcItem = si.items.find((i) => i.productId === service.id)!
    const ptr = await prisma.$transaction((tx) => postPurchaseReturn(tx, fx.tenantA, {
      invoiceId: si.id, reason: 'batal jasa',
      lines: [{ invoiceItemId: siSvcItem.id, qty: 1 }],
    }))
    expect(ptr.status).toBe('POSTED')

    // Cross-supplier payment rejected
    const sup2 = await prisma.supplier.create({ data: { tenantId: fx.tenantA.tenantId, code: 'SUP-OTHER', name: 'Other' } })
    await expect(
      prisma.$transaction((tx) => postSupplierPayment(tx, fx.tenantA, {
        supplierId: sup2.id, method: 'CASH', paymentAccountId: payAcc!.id,
        amount: 100, allocations: [{ invoiceId: si.id, amount: 100 }],
      })),
    ).rejects.toThrow(/does not belong to supplier/)

    void reserveStock
  })
})

describe('Approvals, HR, Dashboard, AI, Idempotency & Export regressions', () => {
  it('supports EXPENSE approval without PR FK crash, blocks self-approval, and avoids RETURN unique collision', async () => {
    const wf = await prisma.approvalWorkflow.create({
      data: {
        tenantId: fx.tenantA.tenantId, documentType: 'EXPENSE', name: 'Expense WF',
        steps: { create: [{ level: 1, name: 'Owner', approverRoleCode: 'OWNER', minAmount: 0 }] },
      },
    })
    void wf
    const exp = await prisma.expense.create({
      data: {
        tenantId: fx.tenantA.tenantId, code: 'EXP-1', expenseDate: new Date(),
        categoryAccountId: fx.acc.INV_ADJ, paymentAccountId: (await prisma.paymentAccount.findFirst({ where: { tenantId: fx.tenantA.tenantId } }))!.id,
        amount: 1000, description: 'atk', status: 'PENDING_APPROVAL', createdBy: fx.tenantA.userId,
      },
    })
    const req = await prisma.$transaction((tx) => submitForApproval(tx, fx.tenantA, 'EXPENSE', exp.id, exp.code, D(1000)))
    expect(req).not.toBeNull()

    // Self-approval blocked
    await expect(prisma.$transaction((tx) => decideApproval(tx, fx.tenantA, req!.id, 'APPROVE'))).rejects.toThrow(/sendiri|FORBIDDEN/i)

    // Another user with OWNER role can RETURN, resetting expense to DRAFT and approvalRequest to RETURNED
    const otherUser = await prisma.user.create({ data: { email: 'approver2@tenant-a.test', name: 'Approver 2', passwordHash: 'x' } })
    const otherMember = await prisma.tenantUser.create({ data: { tenantId: fx.tenantA.tenantId, userId: otherUser.id } })
    const ownerRole = await prisma.role.findFirst({ where: { tenantId: fx.tenantA.tenantId, code: 'OWNER' } })
    await prisma.userRole.create({ data: { tenantId: fx.tenantA.tenantId, userId: otherMember.id, roleId: ownerRole!.id } })
    const approverCtx = { ...fx.tenantA, userId: otherUser.id, tenantUserId: otherMember.id }

    const retRes = await prisma.$transaction((tx) => decideApproval(tx, approverCtx, req!.id, 'RETURN', 'lengkapi nota'))
    expect(retRes.status).toBe('RETURNED')
    const expAfter = await prisma.expense.findUnique({ where: { id: exp.id } })
    expect(expAfter?.status).toBe('DRAFT')
    // Cannot re-decide a RETURNED approval request (no P2002 collision)
    await expect(prisma.$transaction((tx) => decideApproval(tx, approverCtx, req!.id, 'APPROVE'))).rejects.toThrow(/already RETURNED/)
  })

  it('scopes payroll overtime to period, rejects negative net, avoids wasted JE sequence, and filters depreciation by acquisitionDate', async () => {
    const accAccum = await prisma.account.create({ data: { tenantId: fx.tenantA.tenantId, code: '1-1590', name: 'Akum', type: 'ASSET' } })
    const accDep = await prisma.account.create({ data: { tenantId: fx.tenantA.tenantId, code: '5-3090', name: 'Dep', type: 'EXPENSE' } })
    const accSalPay = await prisma.account.create({ data: { tenantId: fx.tenantA.tenantId, code: '2-2090', name: 'Utang Gaji', type: 'LIABILITY' } })
    const accSalExp = await prisma.account.create({ data: { tenantId: fx.tenantA.tenantId, code: '5-2090', name: 'Beban Gaji', type: 'EXPENSE' } })
    for (const [key, accountId] of Object.entries({ ACCUM_DEPRECIATION: accAccum.id, DEPRECIATION_EXPENSE: accDep.id, SALARY_PAYABLE: accSalPay.id, SALARY_EXPENSE: accSalExp.id })) {
      await prisma.accountMapping.create({ data: { tenantId: fx.tenantA.tenantId, key, accountId } })
    }

    const empNeg = await prisma.employee.create({
      data: {
        tenantId: fx.tenantA.tenantId, code: 'E-NEG', name: 'Neg', hireDate: new Date(2026, 0, 1),
        baseSalary: 1000, deductionsJson: JSON.stringify([{ name: 'Potongan', amount: 2000 }]),
      },
    })
    await expect(prisma.$transaction((tx) => generatePayroll(tx, fx.tenantA, 2026, 8))).rejects.toThrow(/negatif/)
    await prisma.employee.update({ where: { id: empNeg.id }, data: { deductionsJson: '[]' } })

    const otAug = await prisma.overtimeRequest.create({
      data: {
        tenantId: fx.tenantA.tenantId, employeeId: empNeg.id, date: new Date(Date.UTC(2026, 7, 15)),
        hours: 2, ratePerHour: 100, amount: 200, status: 'APPROVED',
      },
    })
    const otSep = await prisma.overtimeRequest.create({
      data: {
        tenantId: fx.tenantA.tenantId, employeeId: empNeg.id, date: new Date(Date.UTC(2026, 8, 15)),
        hours: 2, ratePerHour: 100, amount: 200, status: 'APPROVED',
      },
    })

    const pAug = await prisma.$transaction((tx) => generatePayroll(tx, fx.tenantA, 2026, 8))
    expect(D(pAug.totalGross).toFixed(2)).toBe('1200.00')
    expect((await prisma.overtimeRequest.findUnique({ where: { id: otAug.id } }))?.includedInPeriodId).toBe(pAug.id)
    expect((await prisma.overtimeRequest.findUnique({ where: { id: otSep.id } }))?.includedInPeriodId).toBeNull()

    const payAcc = await prisma.paymentAccount.findFirst({ where: { tenantId: fx.tenantA.tenantId } })
    const seqBefore = await prisma.documentSequence.findUnique({
      where: { tenantId_docType_year: { tenantId: fx.tenantA.tenantId, docType: 'JE', year: new Date().getFullYear() } },
    })
    await prisma.$transaction((tx) => postPayroll(tx, fx.tenantA, pAug.id, payAcc!.id))
    const seqAfter = await prisma.documentSequence.findUnique({
      where: { tenantId_docType_year: { tenantId: fx.tenantA.tenantId, docType: 'JE', year: new Date().getFullYear() } },
    })
    expect(seqAfter!.lastNumber - (seqBefore?.lastNumber ?? 0)).toBe(1)

    // Asset acquired in Dec 2026 must NOT be depreciated in Oct 2026
    await prisma.fixedAsset.create({
      data: {
        tenantId: fx.tenantA.tenantId, code: 'FA-FUT', name: 'Future',
        acquisitionDate: new Date(2026, 11, 1), cost: 12_000, salvageValue: 0, usefulLifeMonths: 12, createdBy: fx.tenantA.userId,
      },
    })
    await expect(prisma.$transaction((tx) => runDepreciation(tx, fx.tenantA, 2026, 10))).rejects.toThrow(/Tidak ada aset/)
  })

  it('fixes dashboard yesterday range & branchId filter, forecast variance & error, idempotency cleanup, and CSV sanitization', async () => {
    const yest = resolveRange('yesterday')
    expect(yest.to.getTime() - yest.from.getTime()).toBeGreaterThan(80_000_000)

    const branch = await prisma.branch.findFirst({ where: { tenantId: fx.tenantA.tenantId } })
    const summary = await dashboardSummary(fx.tenantA, resolveRange('this_month'), branch!.id)
    expect(summary.salesCount).toBeTypeOf('number')

    await expect(forecastProduct(fx.tenantA, 'nonexistent-id')).rejects.toThrow(BusinessError)
    expect(extractToolArgs('forecast_product', 'Prediksi stok MI-GOR-85')).toEqual({ productCode: 'MI-GOR-85' })
    expect(extractToolArgs('get_revenue_profit', 'Omzet 90 hari terakhir')).toEqual({ days: 90 })

    // Idempotency cleans lock on error & rejects cross-endpoint reuse
    const req1 = new NextRequest('http://localhost/api/v1/a', { headers: { 'Idempotency-Key': 'k-err-1' } })
    await expect(withIdempotency(fx.tenantA, req1, '/api/v1/a', async () => { throw new Error('boom') })).rejects.toThrow('boom')
    const okRes = await withIdempotency(fx.tenantA, req1, '/api/v1/a', async () => ({ saved: true }))
    expect(okRes.replayed).toBe(false)
    await expect(withIdempotency(fx.tenantA, req1, '/api/v1/b', async () => ({}))).rejects.toThrow(/different endpoint/)

    // Formula injection neutralization
    expect(sanitizeSpreadsheetCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)")
    expect(sanitizeSpreadsheetCell('+1+1')).toBe("'+1+1")
    expect(sanitizeSpreadsheetCell('-cmd')).toBe("'-cmd")
    expect(sanitizeSpreadsheetCell('@HYPERLINK')).toBe("'@HYPERLINK")
    expect(sanitizeSpreadsheetCell('Normal Text')).toBe('Normal Text')
  })
})
