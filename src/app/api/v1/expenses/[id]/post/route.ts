import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, audit, withIdempotency } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { postJournal } from '@/server/services/journal'
import { BusinessError } from '@/server/errors'

const postSchema = z.object({}).optional()

/** Posting expense: Dr akun beban (amount), Cr akun bayar (amount). taxAmount hanya tercatat di dokumen. */
export const POST = withTenant(async (req: NextRequest, ctx, params) => {
  requirePermission(ctx, 'finance.journal.post')
  await parseBody(req, postSchema)
  const { id } = params

  const result = await withIdempotency<{ id: string; code: string; journalEntryId: string }>(
    ctx, req, '/api/v1/expenses/post',
    async () => prisma.$transaction(async (tx) => {
      const expense = await tx.expense.findFirst({ where: { id, tenantId: ctx.tenantId } })
      if (!expense) throw new BusinessError('NOT_FOUND', 'Expense not found')
      if (expense.status !== 'APPROVED') {
        throw new BusinessError('BUSINESS_RULE', `Only APPROVED expenses can be posted (current: ${expense.status})`)
      }
      if (expense.journalEntryId) throw new BusinessError('BUSINESS_RULE', 'Expense already posted')

      const entry = await postJournal(tx, ctx, {
        date: expense.expenseDate,
        description: `Expense ${expense.code}: ${expense.description}`,
        sourceType: 'EXPENSE',
        sourceId: expense.id,
        lines: [
          { accountId: expense.categoryAccountId, debit: expense.amount, memo: expense.description },
          { accountId: expense.paymentAccountId, credit: expense.amount, memo: expense.description },
        ],
      })

      const updated = await tx.expense.update({
        where: { id: expense.id },
        data: { status: 'POSTED', journalEntryId: entry.id },
      })
      await audit(ctx, 'POST', 'Expense', expense.id, { code: expense.code, journal: entry.code })
      return { id: updated.id, code: updated.code, journalEntryId: entry.id }
    }),
  )
  return ok(result, 201)
})
