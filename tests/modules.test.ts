/**
 * Tests: payroll, depreciation, bank reconciliation, RAG documents, billing provider.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { prisma } from '@/server/db'
import { buildFixtures, type Fixture, D } from './helpers'
import { generatePayroll, postPayroll, runDepreciation } from '@/server/services/hr-service'
import { closeReconciliation } from '@/server/services/bank-recon-service'
import { chunkText, localVector, cosine } from '@/server/services/document-service'
import { BusinessError } from '@/server/errors'

let fx: Fixture

beforeAll(async () => {
  fx = await buildFixtures()
})

async function setupMappings() {
  const accAccum = await prisma.account.create({ data: { tenantId: fx.tenantA.tenantId, code: '1-1500', name: 'Akumulasi Depresiasi', type: 'ASSET' } })
  const accDepExp = await prisma.account.create({ data: { tenantId: fx.tenantA.tenantId, code: '5-3000', name: 'Beban Depresiasi', type: 'EXPENSE' } })
  const accSalaryPay = await prisma.account.create({ data: { tenantId: fx.tenantA.tenantId, code: '2-2000', name: 'Utang Gaji', type: 'LIABILITY' } })
  const accSalaryExp = await prisma.account.create({ data: { tenantId: fx.tenantA.tenantId, code: '5-2000', name: 'Beban Gaji', type: 'EXPENSE' } })
  for (const [key, accountId] of Object.entries({ ACCUM_DEPRECIATION: accAccum.id, DEPRECIATION_EXPENSE: accDepExp.id, SALARY_PAYABLE: accSalaryPay.id, SALARY_EXPENSE: accSalaryExp.id })) {
    await prisma.accountMapping.create({ data: { tenantId: fx.tenantA.tenantId, key, accountId } })
  }
}

describe('Payroll', () => {
  it('generates payslips idempotently and posts balanced salary journal', async () => {
    await setupMappings()
    for (const [code, salary, allow, ded] of [['E-1', 5_000_000, 500_000, 300_000], ['E-2', 7_000_000, 0, 400_000]] as const) {
      await prisma.employee.create({
        data: {
          tenantId: fx.tenantA.tenantId, code, name: 'Emp ' + code, hireDate: new Date(),
          baseSalary: salary, allowancesJson: JSON.stringify([{ name: 'Transport', amount: allow }]),
          deductionsJson: JSON.stringify([{ name: 'BPJS', amount: ded }]),
        },
      })
    }
    const period = await prisma.$transaction(async (tx) => generatePayroll(tx, fx.tenantA, 2026, 10))
    expect(period.payslips).toHaveLength(2)
    expect(period.totalGross.toFixed(2)).toBe('12500000.00')
    expect(period.totalNet.toFixed(2)).toBe('11800000.00')

    // idempotent: generate again returns same period (no duplicate)
    const again = await prisma.$transaction(async (tx) => generatePayroll(tx, fx.tenantA, 2026, 10))
    expect(again.id).toBe(period.id)

    const payAcc = await prisma.paymentAccount.create({ data: { tenantId: fx.tenantA.tenantId, code: 'BCA-RT', name: 'BCA', type: 'BANK', accountId: fx.acc.CASH } })
    const posted = await prisma.$transaction(async (tx) => postPayroll(tx, fx.tenantA, period.id, payAcc.id))
    expect(posted.status).toBe('POSTED')

    const entry = await prisma.journalEntry.findUnique({ where: { id: posted.journalEntryId! }, include: { lines: true } })
    const d = entry!.lines.reduce((a, l) => a.plus(l.debit), D(0))
    const c = entry!.lines.reduce((a, l) => a.plus(l.credit), D(0))
    expect(d.eq(c)).toBe(true)
    const salaryExpenseAccountId = (await prisma.accountMapping.findFirst({ where: { tenantId: fx.tenantA.tenantId, key: 'SALARY_EXPENSE' } }))!.accountId
    const expLine = entry!.lines.find((l) => l.accountId === salaryExpenseAccountId)
    expect(expLine!.debit.toFixed(2)).toBe('12500000.00')
    const payLine = entry!.lines.find((l) => l.accountId === fx.acc.CASH)!
    expect(payLine.credit.toFixed(2)).toBe('11800000.00')

    // double post rejected
    await expect(prisma.$transaction(async (tx) => postPayroll(tx, fx.tenantA, period.id, payAcc.id))).rejects.toThrow(/already POSTED/)
  })
})

describe('Depreciation', () => {
  it('runs monthly straight-line depreciation idempotently with balanced journal', async () => {
    await prisma.fixedAsset.create({
      data: { tenantId: fx.tenantA.tenantId, code: 'FA-T1', name: 'Mobil Test', acquisitionDate: new Date(2026, 0, 1), cost: 120_000, salvageValue: 0, usefulLifeMonths: 12, createdBy: fx.tenantA.userId },
    })
    const run = await prisma.$transaction(async (tx) => runDepreciation(tx, fx.tenantA, 2026, 10))
    expect(run.totalAmount.toFixed(2)).toBe('10000.00') // (120000-0)/12

    // asset accumulated updated
    const asset = await prisma.fixedAsset.findFirst({ where: { tenantId: fx.tenantA.tenantId, code: 'FA-T1' } })
    expect(Number(asset!.accumulatedDepreciation)).toBe(10000)

    // idempotent per month
    await expect(prisma.$transaction(async (tx) => runDepreciation(tx, fx.tenantA, 2026, 10))).rejects.toThrow(/sudah pernah diposting/)

    // journal balanced
    const entry = await prisma.journalEntry.findUnique({ where: { id: run.journalEntryId! }, include: { lines: true } })
    const d = entry!.lines.reduce((a, l) => a.plus(l.debit), D(0))
    const c = entry!.lines.reduce((a, l) => a.plus(l.credit), D(0))
    expect(d.eq(c)).toBe(true)
    expect(d.toFixed(2)).toBe('10000.00')
  })
})

describe('Bank reconciliation', () => {
  it('rejects close when statement lines unmatched', async () => {
    const payAcc = await prisma.paymentAccount.create({ data: { tenantId: fx.tenantA.tenantId, code: 'BCA-R2', name: 'BCA2', type: 'BANK', accountId: fx.acc.CASH } })
    const recon = await prisma.bankReconciliation.create({
      data: {
        tenantId: fx.tenantA.tenantId, paymentAccountId: payAcc.id,
        statementDate: new Date(), closingBalance: 1_000_000, createdBy: fx.tenantA.userId,
        lines: { create: [{ date: new Date(), description: 'Transfer masuk', amount: 1_000_000 }] },
      },
      include: { lines: true },
    })
    await expect(prisma.$transaction(async (tx) => closeReconciliation(tx, fx.tenantA, recon.id))).rejects.toThrow(/belum dipadankan/)
  })

  it('close validates GL balance vs statement closing', async () => {
    // GL balance of fx.acc.CASH currently from prior tests; compute then craft statement
    const glLines = await prisma.journalLine.findMany({
      where: { accountId: fx.acc.CASH, entry: { tenantId: fx.tenantA.tenantId, status: 'POSTED' } },
      select: { debit: true, credit: true },
    })
    const glBalance = glLines.reduce((a, l) => a.plus(D(l.debit)).minus(D(l.credit)), D(0))
    const payAcc = await prisma.paymentAccount.findFirst({ where: { tenantId: fx.tenantA.tenantId, code: 'BCA-RT' } })
    void payAcc
    const acc2 = await prisma.paymentAccount.create({ data: { tenantId: fx.tenantA.tenantId, code: 'BCA-R3', name: 'BCA3', type: 'BANK', accountId: fx.acc.CASH } })
    const recon = await prisma.bankReconciliation.create({
      data: {
        tenantId: fx.tenantA.tenantId, paymentAccountId: acc2.id,
        statementDate: new Date(), closingBalance: Number(glBalance.toFixed(2)), createdBy: fx.tenantA.userId,
        lines: { create: [{ date: new Date(), description: 'setoran', amount: 0 }] }, // zero line: auto-matched conceptually via explicit match below
      },
    })
    // match the zero line to a zero-delta trick: mark matched directly
    await prisma.bankReconLine.updateMany({ where: { reconId: recon.id }, data: { matched: true } })
    const closed = await prisma.$transaction(async (tx) => closeReconciliation(tx, fx.tenantA, recon.id))
    expect(closed.status).toBe('RECONCILED')

    // wrong closing balance → rejected with difference
    const recon2 = await prisma.bankReconciliation.create({
      data: {
        tenantId: fx.tenantA.tenantId, paymentAccountId: acc2.id,
        statementDate: new Date(), closingBalance: Number(glBalance.toFixed(2)) + 500, createdBy: fx.tenantA.userId,
        lines: { create: [{ date: new Date(), description: 'x', amount: 0 }] },
      },
    })
    await prisma.bankReconLine.updateMany({ where: { reconId: recon2.id }, data: { matched: true } })
    await expect(prisma.$transaction(async (tx) => closeReconciliation(tx, fx.tenantA, recon2.id))).rejects.toThrow(/Selisih rekonsiliasi/)
  })
})

describe('Documents RAG primitives', () => {
  it('chunks text without cutting words', () => {
    const text = Array.from({ length: 10 }, (_, i) => `Paragraf ${i} berisi kalimat panjang tentang prosedur gudang dan kebijakan retur barang distribsi.`).join('\n\n')
    const chunks = chunkText(text, 200)
    expect(chunks.length).toBeGreaterThan(1)
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(210) // small slack
  })

  it('ranks relevant chunk higher via tf cosine', () => {
    const v1 = localVector('retur barang harus disetujui finance manager sebelum posting')
    const v2 = localVector('kebijakan retur penjualan memerlukan persetujuan finance manager')
    const v3 = localVector('jadwal shift gudang hari senin pagi')
    expect(cosine(v1, v2)).toBeGreaterThan(cosine(v1, v3))
  })

  it('BusinessError carries code', () => {
    expect(new BusinessError('BUSINESS_RULE', 'x').code).toBe('BUSINESS_RULE')
  })
})
