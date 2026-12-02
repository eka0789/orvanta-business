import { Prisma } from '@prisma/client'
import { D, DOC_TYPE } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'
import { nextDocNumber } from './numbering'
import type { TenantContext } from '@/server/auth/session'

type Tx = Prisma.TransactionClient

export interface JournalLineInput {
  accountId: string
  debit?: string | number | Prisma.Decimal
  credit?: string | number | Prisma.Decimal
  memo?: string | null
}

export interface PostJournalInput {
  date: Date
  description: string
  sourceType: string
  sourceId?: string
  companyId?: string | null
  lines: JournalLineInput[]
}

/**
 * Double-entry journal poster (ADR-004: immutable once posted).
 * Rules enforced:
 *  - ≥ 2 lines, every line has non-negative amounts and exactly one of debit/credit > 0
 *  - Σdebit == Σcredit (balance)
 *  - accounts must belong to the tenant and be postable
 *  - fiscal period must be OPEN
 *  - companyId defaults to the tenant's primary company for multi-company consolidation
 */
export async function postJournal(tx: Tx, ctx: TenantContext, input: PostJournalInput) {
  const lines = input.lines.map((l) => ({
    accountId: l.accountId,
    debit: new Prisma.Decimal(l.debit ?? 0),
    credit: new Prisma.Decimal(l.credit ?? 0),
    memo: l.memo,
  }))

  if (lines.length < 2) throw new BusinessError('BUSINESS_RULE', 'Journal entry needs at least 2 lines')
  for (const l of lines) {
    if (l.debit.lt(0) || l.credit.lt(0) || (l.debit.gt(0) === l.credit.gt(0))) {
      throw new BusinessError('BUSINESS_RULE', 'Each journal line must have non-negative amounts with exactly one of debit or credit greater than 0')
    }
  }

  const totalDebit = lines.reduce((a, l) => a.plus(l.debit), D(0))
  const totalCredit = lines.reduce((a, l) => a.plus(l.credit), D(0))
  if (totalDebit.isZero()) throw new BusinessError('BUSINESS_RULE', 'Journal total cannot be zero')
  if (!totalDebit.eq(totalCredit)) {
    throw new BusinessError('BUSINESS_RULE', `Journal is not balanced: debit ${totalDebit.toFixed(2)} ≠ credit ${totalCredit.toFixed(2)}`)
  }

  const accountIds = [...new Set(lines.map((l) => l.accountId))]
  const accounts = await tx.account.findMany({ where: { id: { in: accountIds }, tenantId: ctx.tenantId, isActive: true } })
  if (accounts.length !== accountIds.length) {
    throw new BusinessError('BUSINESS_RULE', 'Journal references an unknown/inactive account for this tenant')
  }
  if (accounts.some((a) => !a.isPostable)) {
    throw new BusinessError('BUSINESS_RULE', 'Journal references a non-postable (header) account')
  }

  let companyId: string | null = null
  if (input.companyId) {
    const company = await tx.company.findFirst({ where: { id: input.companyId, tenantId: ctx.tenantId }, select: { id: true } })
    if (!company) throw new BusinessError('NOT_FOUND', 'Company not found in this tenant')
    companyId = company.id
  } else {
    const primary = await tx.company.findFirst({ where: { tenantId: ctx.tenantId }, orderBy: { id: 'asc' }, select: { id: true } })
    companyId = primary?.id ?? null
  }

  const period = await getOpenPeriod(tx, ctx.tenantId, input.date)

  const code = await nextDocNumber(tx, ctx.tenantId, DOC_TYPE.JE)
  const entry = await tx.journalEntry.create({
    data: {
      tenantId: ctx.tenantId,
      companyId,
      code,
      entryDate: input.date,
      periodId: period.id,
      status: 'POSTED',
      description: input.description,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      postedAt: new Date(),
      createdBy: ctx.userId,
      lines: { create: lines.map((l) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit, memo: l.memo })) },
    },
    include: { lines: true },
  })

  // Double-check persisted balance (defense in depth)
  const pd = entry.lines.reduce((a, l) => a.plus(l.debit), D(0))
  const pc = entry.lines.reduce((a, l) => a.plus(l.credit), D(0))
  if (!pd.eq(pc)) throw new BusinessError('INTERNAL', 'Persisted journal is unbalanced — rolling back')

  return entry
}

/** Reverse a posted journal with an opposite entry; original becomes REVERSED. */
export async function reverseJournal(tx: Tx, ctx: TenantContext, entryId: string, reason: string) {
  const entry = await tx.journalEntry.findFirst({
    where: { id: entryId, tenantId: ctx.tenantId },
    include: { lines: true },
  })
  if (!entry) throw new BusinessError('NOT_FOUND', 'Journal entry not found')
  if (entry.status !== 'POSTED') throw new BusinessError('BUSINESS_RULE', 'Only POSTED journals can be reversed')
  if (entry.reversedById) throw new BusinessError('BUSINESS_RULE', 'Journal already reversed')

  const reversal = await postJournal(tx, ctx, {
    date: new Date(),
    description: `Reversal of ${entry.code}: ${reason}`,
    sourceType: 'REVERSAL',
    sourceId: entry.id,
    companyId: entry.companyId,
    lines: entry.lines.map((l) => ({ accountId: l.accountId, debit: l.credit, credit: l.debit, memo: `Reversal ${l.memo ?? ''}` })),
  })

  await tx.journalEntry.update({
    where: { id: entry.id },
    data: { status: 'REVERSED', reversedById: reversal.id },
  })
  return reversal
}

export async function getOpenPeriod(tx: Tx, tenantId: string, date: Date) {
  const year = date.getFullYear()
  const month = date.getMonth() + 1
  let period = await tx.fiscalPeriod.findUnique({
    where: { tenantId_year_month: { tenantId, year, month } },
  })
  if (!period) {
    period = await tx.fiscalPeriod.create({ data: { tenantId, year, month, status: 'OPEN' } })
  }
  if (period.status !== 'OPEN') {
    throw new BusinessError('BUSINESS_RULE', `Fiscal period ${year}-${String(month).padStart(2, '0')} is CLOSED`)
  }
  return period
}

/** Map a logical account key (e.g. AR, COGS) to the tenant-configured account id. */
export async function mapAccounts(tx: Tx, tenantId: string, keys: string[]): Promise<Record<string, string>> {
  const rows = await tx.accountMapping.findMany({
    where: { tenantId, key: { in: keys } },
  })
  const out: Record<string, string> = {}
  for (const r of rows) out[r.key] = r.accountId
  for (const k of keys) {
    if (!out[k]) throw new BusinessError('BUSINESS_RULE', `Account mapping missing for key: ${k}. Configure in Settings → Accounting.`)
  }
  return out
}
