import { Prisma } from '@prisma/client'
import type { DocType } from '@/server/domain/enums'

type Tx = Prisma.TransactionClient

/**
 * Atomic per-tenant document numbering: SO-2026-000042
 * MUST be called inside the caller's transaction to avoid gaps/dupes.
 */
export async function nextDocNumber(tx: Tx, tenantId: string, docType: DocType): Promise<string> {
  const year = new Date().getFullYear()
  const seq = await tx.documentSequence.upsert({
    where: { tenantId_docType_year: { tenantId, docType, year } },
    create: { tenantId, docType, year, lastNumber: 0 },
    update: {},
  })
  const next = seq.lastNumber + 1
  await tx.documentSequence.update({
    where: { id: seq.id },
    data: { lastNumber: next },
  })
  return `${docType}-${year}-${String(next).padStart(6, '0')}`
}
