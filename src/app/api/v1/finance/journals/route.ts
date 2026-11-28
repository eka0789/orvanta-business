import { NextRequest } from 'next/server'
import { z } from 'zod'
import { withTenant, ok, parseBody, parseQuery, audit } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { listJournals } from '@/server/services/finance-service'
import { postJournal, reverseJournal } from '@/server/services/journal'

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  from: z.string().optional(),
  to: z.string().optional(),
})

export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.view')
  const q = parseQuery(req, listQuery)
  return ok(await listJournals(ctx, {
    page: q.page, pageSize: q.pageSize,
    from: q.from ? new Date(q.from) : undefined,
    to: q.to ? new Date(q.to) : undefined,
  }))
})

const createSchema = z.object({
  entryDate: z.string().optional(),
  description: z.string().min(3).max(300),
  lines: z.array(z.object({
    accountId: z.string(),
    debit: z.number().nonnegative().default(0),
    credit: z.number().nonnegative().default(0),
    memo: z.string().optional().nullable(),
  })).min(2).max(50),
})

/** Manual journal entry — requires finance.journal.post; double-entry validated by JournalService. */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.journal.post')
  const body = await parseBody(req, createSchema)
  const entry = await prisma.$transaction(async (tx) => {
    // manual entries post through configured account list only — direct account ids validated inside postJournal
    return postJournal(tx, ctx, {
      date: body.entryDate ? new Date(body.entryDate) : new Date(),
      description: `Manual: ${body.description}`,
      sourceType: 'MANUAL',
      lines: body.lines,
    })
  })
  await audit(ctx, 'POST', 'JournalEntry', entry.id, { code: entry.code })
  return ok(entry, 201)
})

const reverseSchema = z.object({ entryId: z.string(), reason: z.string().min(3).max(300) })

/** Reverse a posted journal (correction path — ADR-004). */
export const PUT = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'finance.journal.reverse')
  const body = await parseBody(req, reverseSchema)
  const reversal = await prisma.$transaction(async (tx) => reverseJournal(tx, ctx, body.entryId, body.reason))
  await audit(ctx, 'REVERSE', 'JournalEntry', body.entryId, { reversalCode: reversal.code, reason: body.reason })
  return ok(reversal, 201)
})
