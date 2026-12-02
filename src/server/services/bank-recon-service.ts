import { Prisma } from '@prisma/client'
import { D } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'
import type { TenantContext } from '@/server/auth/session'

type Tx = Prisma.TransactionClient

/**
 * Bank reconciliation.
 * Close control: saldo buku besar akun terkait s/d statementDate harus sama
 * dengan saldo penutupan rekening koran (toleransi 0.01) — kontrol sungguhan.
 */
export async function closeReconciliation(tx: Tx, ctx: TenantContext, reconId: string) {
  const recon = await tx.bankReconciliation.findFirst({
    where: { id: reconId, tenantId: ctx.tenantId },
    include: { lines: true },
  })
  if (!recon) throw new BusinessError('NOT_FOUND', 'Reconciliation not found')
  if (recon.status !== 'DRAFT') throw new BusinessError('BUSINESS_RULE', 'Already reconciled')

  const unmatched = recon.lines.filter((l) => !l.matched)
  if (unmatched.length > 0) {
    throw new BusinessError('BUSINESS_RULE', `${unmatched.length} baris rekening koran belum dipadankan`)
  }

  // saldo GL akun kas/bank terkait s/d tanggal statement (POSTED + REVERSED agar reversal net = 0)
  const paymentAccount = await tx.paymentAccount.findFirst({ where: { id: recon.paymentAccountId, tenantId: ctx.tenantId } })
  if (!paymentAccount) throw new BusinessError('NOT_FOUND', 'Payment account not found')
  const glLines = await tx.journalLine.findMany({
    where: {
      accountId: paymentAccount.accountId,
      entry: { tenantId: ctx.tenantId, status: { in: ['POSTED', 'REVERSED'] }, entryDate: { lte: recon.statementDate } },
    },
    select: { debit: true, credit: true },
  })
  const glBalance = glLines.reduce((a, l) => a.plus(new Prisma.Decimal(l.debit)).minus(new Prisma.Decimal(l.credit)), new Prisma.Decimal(0))
  const difference = glBalance.minus(D(recon.closingBalance))
  if (difference.abs().greaterThan('0.01')) {
    throw new BusinessError(
      'BUSINESS_RULE',
      `Selisih rekonsiliasi ${difference.toFixed(2)}: saldo GL ${glBalance.toFixed(2)} ≠ saldo koran ${D(recon.closingBalance).toFixed(2)}`,
    )
  }

  return tx.bankReconciliation.update({
    where: { id: recon.id },
    data: { status: 'RECONCILED', closedAt: new Date(), openingBalance: glBalance.minus(statementDelta(recon.lines)) },
  })
}

function statementDelta(lines: { amount: Prisma.Decimal; matched: boolean }[]): Prisma.Decimal {
  return lines.reduce((a, l) => a.plus(D(l.amount)), new Prisma.Decimal(0))
}
