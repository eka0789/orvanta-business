import { Prisma } from '@prisma/client'
import { D } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'
import type { TenantContext } from '@/server/auth/session'
import { mapAccounts, postJournal, getOpenPeriod } from './journal'

type Tx = Prisma.TransactionClient

interface Component { name: string; amount: string | number }

function parseComponents(json: string): Component[] {
  try {
    const arr = JSON.parse(json)
    return Array.isArray(arr) ? arr : []
  } catch {
    return []
  }
}

/**
 * Payroll period: generate payslips dari data employee (idempotent per bulan),
 * posting: Dr Salary Expense (gross) / Cr Cash-Bank (net) + Cr Salary Payable (potongan).
 * Configurable per employee (bukan hardcode pajak/ketenagakerjaan — master spec Module H).
 */
export async function generatePayroll(tx: Tx, ctx: TenantContext, year: number, month: number) {
  const existing = await tx.payrollPeriod.findUnique({
    where: { tenantId_year_month: { tenantId: ctx.tenantId, year, month } },
    include: { payslips: { include: { employee: { select: { code: true, name: true, position: true } } } } },
  })
  if (existing) return existing // idempotent

  const employees = await tx.employee.findMany({ where: { tenantId: ctx.tenantId, status: 'ACTIVE' } })
  if (employees.length === 0) throw new BusinessError('BUSINESS_RULE', 'Tidak ada karyawan aktif')

  const periodStart = new Date(year, month - 1, 1)
  const periodEnd = new Date(year, month, 0, 23, 59, 59, 999)

  // FR-010: lembur APPROVED pada periode bulan ini yang belum masuk periode mana pun
  const openOvertime = await tx.overtimeRequest.findMany({
    where: {
      tenantId: ctx.tenantId,
      status: 'APPROVED',
      includedInPeriodId: null,
      employeeId: { in: employees.map((e) => e.id) },
      date: { gte: periodStart, lte: periodEnd },
    },
    select: { id: true, employeeId: true, amount: true },
  })
  const overtimeByEmployee = new Map<string, Prisma.Decimal>()
  for (const ot of openOvertime) {
    overtimeByEmployee.set(ot.employeeId, (overtimeByEmployee.get(ot.employeeId) ?? D(0)).plus(D(ot.amount)))
  }

  let totalGross = new Prisma.Decimal(0)
  let totalNet = new Prisma.Decimal(0)
  const period = await tx.payrollPeriod.create({
    data: { tenantId: ctx.tenantId, year, month, status: 'DRAFT', createdBy: ctx.userId },
  })
  for (const e of employees) {
    const overtime = overtimeByEmployee.get(e.id) ?? new Prisma.Decimal(0)
    const allowances = parseComponents(e.allowancesJson)
      .reduce((a, c) => a.plus(D(c.amount)), new Prisma.Decimal(0))
      .plus(overtime)
    const deductions = parseComponents(e.deductionsJson).reduce((a, c) => a.plus(D(c.amount)), new Prisma.Decimal(0))
    const gross = D(e.baseSalary).plus(allowances)
    const net = gross.minus(deductions)
    if (net.lessThan(0)) {
      throw new BusinessError('BUSINESS_RULE', `Gaji bersih karyawan ${e.code} tidak boleh negatif (gross ${gross.toFixed(2)} < potongan ${deductions.toFixed(2)})`)
    }
    totalGross = totalGross.plus(gross)
    totalNet = totalNet.plus(net)
    await tx.payslip.create({
      data: {
        tenantId: ctx.tenantId, periodId: period.id, employeeId: e.id,
        baseSalary: D(e.baseSalary), allowances, deductions, net,
      },
    })
  }
  if (openOvertime.length > 0) {
    await tx.overtimeRequest.updateMany({
      where: { id: { in: openOvertime.map((o) => o.id) } },
      data: { includedInPeriodId: period.id },
    })
  }
  return tx.payrollPeriod.update({
    where: { id: period.id },
    data: { totalGross, totalNet },
    include: { payslips: { include: { employee: { select: { code: true, name: true, position: true } } } } },
  })
}

export async function postPayroll(tx: Tx, ctx: TenantContext, periodId: string, paymentAccountId: string) {
  const period = await tx.payrollPeriod.findFirst({
    where: { id: periodId, tenantId: ctx.tenantId },
    include: { payslips: { include: { employee: true } } },
  })
  if (!period) throw new BusinessError('NOT_FOUND', 'Payroll period not found')
  if (period.status !== 'DRAFT') throw new BusinessError('BUSINESS_RULE', `Payroll already ${period.status}`)
  if (period.payslips.length === 0) throw new BusinessError('BUSINESS_RULE', 'Period has no payslips — generate first')

  const paymentAccount = await tx.paymentAccount.findFirst({ where: { id: paymentAccountId, tenantId: ctx.tenantId } })
  if (!paymentAccount) throw new BusinessError('NOT_FOUND', 'Payment account not found')

  // potongan (deductions) dihutangkan; net dibayar sekarang
  const totalDeductions = period.payslips.reduce((a, p) => a.plus(D(p.deductions)), new Prisma.Decimal(0))
  const gross = D(period.totalGross)
  const net = D(period.totalNet)
  if (net.lessThan(0)) throw new BusinessError('BUSINESS_RULE', 'Total gaji bersih payroll tidak boleh negatif')

  const accounts = await mapAccounts(tx, ctx.tenantId, ['SALARY_EXPENSE', 'SALARY_PAYABLE'])
  const periodDate = new Date(period.year, period.month - 1, 28) // akhir bulan periode

  const entry = await postJournal(tx, ctx, {
    date: periodDate,
    description: `Payroll ${period.year}-${String(period.month).padStart(2, '0')} (${period.payslips.length} karyawan)`,
    sourceType: 'PAYROLL',
    sourceId: period.id,
    lines: [
      { accountId: accounts.SALARY_EXPENSE, debit: gross },
      ...(net.greaterThan(0) ? [{ accountId: paymentAccount.accountId, credit: net, memo: paymentAccount.name }] : []),
      ...(totalDeductions.greaterThan(0) ? [{ accountId: accounts.SALARY_PAYABLE, credit: totalDeductions }] : []),
    ],
  })

  return tx.payrollPeriod.update({
    where: { id: period.id },
    data: { status: 'POSTED', journalEntryId: entry.id, postedAt: new Date() },
    include: { payslips: { include: { employee: { select: { code: true, name: true, position: true } } } } },
  })
}

/**
 * Monthly straight-line depreciation — idempotent per bulan (DepreciationRun unique).
 * Hanya mendepresiasi aset yang sudah diperoleh s/d akhir bulan periode.
 * Journal: Dr Depreciation Expense / Cr Accumulated Depreciation.
 */
export async function runDepreciation(tx: Tx, ctx: TenantContext, year: number, month: number) {
  const existing = await tx.depreciationRun.findUnique({
    where: { tenantId_year_month: { tenantId: ctx.tenantId, year, month } },
  })
  if (existing) throw new BusinessError('CONFLICT', `Depresiasi ${year}-${String(month).padStart(2, '0')} sudah pernah diposting`)

  const periodEnd = new Date(year, month, 0, 23, 59, 59, 999)
  const assets = await tx.fixedAsset.findMany({
    where: { tenantId: ctx.tenantId, status: 'ACTIVE', acquisitionDate: { lte: periodEnd } },
  })
  if (assets.length === 0) throw new BusinessError('BUSINESS_RULE', 'Tidak ada aset tetap aktif untuk periode ini')

  const lines: { assetId: string; amount: Prisma.Decimal }[] = []
  let total = new Prisma.Decimal(0)
  for (const a of assets) {
    if (a.usefulLifeMonths <= 0) continue
    const monthly = D(a.cost).minus(D(a.salvageValue)).div(D(a.usefulLifeMonths)).toDecimalPlaces(2)
    const accumulated = D(a.accumulatedDepreciation)
    const remainingBook = D(a.cost).minus(D(a.salvageValue)).minus(accumulated)
    const amount = monthly.greaterThan(remainingBook) ? (remainingBook.greaterThan(0) ? remainingBook : new Prisma.Decimal(0)) : monthly
    if (amount.greaterThan(0)) {
      lines.push({ assetId: a.id, amount })
      total = total.plus(amount)
    }
  }
  if (total.isZero()) throw new BusinessError('BUSINESS_RULE', 'Semua aset sudah terdepresiasi penuh')

  const periodDate = new Date(year, month - 1, 28)
  await getOpenPeriod(tx, ctx.tenantId, periodDate)
  const accounts = await mapAccounts(tx, ctx.tenantId, ['ACCUM_DEPRECIATION', 'DEPRECIATION_EXPENSE'])

  const entry = await postJournal(tx, ctx, {
    date: periodDate,
    description: `Depresiasi aset tetap ${year}-${String(month).padStart(2, '0')} (${lines.length} aset)`,
    sourceType: 'DEPRECIATION',
    lines: [
      { accountId: accounts.DEPRECIATION_EXPENSE, debit: total },
      { accountId: accounts.ACCUM_DEPRECIATION, credit: total },
    ],
  })

  for (const l of lines) {
    await tx.fixedAsset.update({ where: { id: l.assetId }, data: { accumulatedDepreciation: { increment: l.amount } } })
  }

  return tx.depreciationRun.create({
    data: { tenantId: ctx.tenantId, year, month, status: 'POSTED', totalAmount: total, journalEntryId: entry.id, createdBy: ctx.userId },
  })
}
