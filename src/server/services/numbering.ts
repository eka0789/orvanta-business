import { Prisma } from '@prisma/client'
import type { DocType } from '@/server/domain/enums'

type Tx = Prisma.TransactionClient

/**
 * Atomic per-tenant document numbering: SO-2026-000042
 * Uses atomic increment inside caller's transaction to avoid race conditions.
 */
export async function nextDocNumber(tx: Tx, tenantId: string, docType: DocType): Promise<string> {
  const year = new Date().getFullYear()
  const seq = await tx.documentSequence.upsert({
    where: { tenantId_docType_year: { tenantId, docType, year } },
    create: { tenantId, docType, year, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
  })
  return `${docType}-${year}-${String(seq.lastNumber).padStart(6, '0')}`
}
