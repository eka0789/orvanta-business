import { describe, it, expect, beforeAll } from 'vitest'
import { createHash } from 'crypto'
import { rm } from 'fs/promises'
import path from 'path'
import { jwtVerify } from 'jose'
import { prisma } from '@/server/db'
import { buildFixtures, type Fixture, D } from './helpers'
import { createMfaChallenge, verifyMfaChallenge, createSession, hashToken, getJwtSecret } from '@/server/auth/session'
import { assertBranchAccess, warehouseBranchWhere } from '@/server/auth/branch-scope'
import { postJournal } from '@/server/services/journal'
import { balanceSheet, postClosingEntry, profitAndLoss } from '@/server/services/finance-service'
import { checkRateLimit } from '@/server/rate-limit'
import { getMailer } from '@/server/services/mailer'
import { verifyMidtransSignature } from '@/server/services/billing-service'
import { getStorageProvider } from '@/server/services/storage'
import { buildConversationHistory } from '@/server/ai/chat-service'
import { BusinessError } from '@/server/errors'

let fx: Fixture

beforeAll(async () => {
  fx = await buildFixtures()
})

describe('Production enhancements & P0-P2 verification', () => {
  it('supports tenant-scoped MFA challenge and platform-admin null-tenant sessions', async () => {
    const challenge = await createMfaChallenge(fx.tenantA.userId, fx.tenantA.tenantId)
    await expect(verifyMfaChallenge(challenge)).resolves.toEqual({
      uid: fx.tenantA.userId,
      tid: fx.tenantA.tenantId,
    })

    const token = await createSession({ uid: fx.tenantA.userId, tid: null, tuid: null })
    const { payload } = await jwtVerify(token, getJwtSecret(), {
      audience: 'businessos:session',
      algorithms: ['HS256'],
    })
    expect(payload.uid).toBe(fx.tenantA.userId)
    expect(payload.tid).toBeUndefined()

    const sessionRow = await prisma.userSession.findUnique({ where: { tokenHash: hashToken(token) } })
    expect(sessionRow).not.toBeNull()
    expect(sessionRow?.tenantId).toBeNull()
  })

  it('includes currentEarnings in balanceSheet and zeroes P&L via postClosingEntry', async () => {
    const year = 2026
    const retained = await prisma.account.create({
      data: { tenantId: fx.tenantA.tenantId, code: '3-3000', name: 'Laba Ditahan', type: 'EQUITY' },
    })

    await prisma.$transaction(async (tx) => {
      await postJournal(tx, fx.tenantA, {
        date: new Date(year, 5, 10),
        description: 'Penjualan tunai uji closing',
        sourceType: 'MANUAL',
        lines: [
          { accountId: fx.acc.CASH, debit: D(500_000) },
          { accountId: fx.acc.REVENUE, credit: D(500_000) },
        ],
      })
      await postJournal(tx, fx.tenantA, {
        date: new Date(year, 5, 11),
        description: 'Beban uji closing',
        sourceType: 'MANUAL',
        lines: [
          { accountId: fx.acc.COGS, debit: D(200_000) },
          { accountId: fx.acc.CASH, credit: D(200_000) },
        ],
      })
    })

    const bsBefore = await balanceSheet(fx.tenantA, new Date(year, 11, 31))
    expect(bsBefore.currentEarnings).toBe('300000.00')
    expect(bsBefore.totalEquity).toBe('300000.00')
    expect(bsBefore.checkEquity).toBe('0.00')

    await prisma.$transaction((tx) => postClosingEntry(tx, fx.tenantA, year, retained.id))

    const bsAfter = await balanceSheet(fx.tenantA, new Date(year, 11, 31))
    expect(bsAfter.equity).toBe('300000.00')
    expect(bsAfter.currentEarnings).toBe('0.00')
    expect(bsAfter.totalEquity).toBe('300000.00')
    expect(bsAfter.checkEquity).toBe('0.00')

    const pnlAfter = await profitAndLoss(fx.tenantA, new Date(year, 0, 1), new Date(year, 11, 31))
    expect(pnlAfter.netProfit).toBe('0.00')

    await expect(
      prisma.$transaction((tx) => postClosingEntry(tx, fx.tenantA, year, retained.id)),
    ).rejects.toThrow(BusinessError)
  })

  it('enforces branch scope restrictions on restricted users', () => {
    expect(() => assertBranchAccess(fx.tenantA, 'branch-any')).not.toThrow()
    expect(warehouseBranchWhere(fx.tenantA)).toEqual({})

    const scoped = { ...fx.tenantA, branchIds: ['branch-1'] }
    expect(() => assertBranchAccess(scoped, 'branch-1')).not.toThrow()
    expect(() => assertBranchAccess(scoped, 'branch-2')).toThrow(BusinessError)
    expect(warehouseBranchWhere(scoped)).toEqual({ warehouse: { branchId: { in: ['branch-1'] } } })
    expect(warehouseBranchWhere(scoped, 'branch-1')).toEqual({ warehouse: { branchId: 'branch-1' } })
  })

  it('tracks sliding rate limit buckets with Retry-After seconds', () => {
    const key = `test-rl-${Date.now()}`
    const r1 = checkRateLimit(key, 2, 10_000)
    const r2 = checkRateLimit(key, 2, 10_000)
    const r3 = checkRateLimit(key, 2, 10_000)
    expect(r1).toMatchObject({ allowed: true, remaining: 1 })
    expect(r2).toMatchObject({ allowed: true, remaining: 0 })
    expect(r3.allowed).toBe(false)
    expect(r3.retryAfterSec).toBeGreaterThanOrEqual(1)
  })

  it('selects configured mailer provider and validates env requirements', async () => {
    const prevMailer = process.env.MAILER
    const prevResend = process.env.RESEND_API_KEY
    try {
      delete process.env.MAILER
      expect(getMailer().name).toBe('CONSOLE')

      process.env.MAILER = 'RESEND'
      delete process.env.RESEND_API_KEY
      expect(getMailer().name).toBe('RESEND')
      await expect(getMailer().send('a@b.com', 'Test', 'Body')).rejects.toThrow(/RESEND_API_KEY/)
    } finally {
      if (prevMailer === undefined) delete process.env.MAILER
      else process.env.MAILER = prevMailer
      if (prevResend === undefined) delete process.env.RESEND_API_KEY
      else process.env.RESEND_API_KEY = prevResend
    }
  })

  it('verifies Midtrans SHA-512 webhook signatures safely', () => {
    const orderId = 'ORD-123'
    const statusCode = '200'
    const grossAmount = '500000.00'
    const serverKey = 'Mid-server-secret-test'
    const validSig = createHash('sha512')
      .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
      .digest('hex')

    expect(verifyMidtransSignature(orderId, statusCode, grossAmount, serverKey, validSig)).toBe(true)
    expect(verifyMidtransSignature(orderId, statusCode, '999999.00', serverKey, validSig)).toBe(false)
    expect(verifyMidtransSignature(orderId, statusCode, grossAmount, serverKey, 'invalid')).toBe(false)
  })

  it('round-trips files on LocalStorageProvider and strips path traversal', async () => {
    const prevEndpoint = process.env.S3_ENDPOINT
    delete process.env.S3_ENDPOINT
    const storage = getStorageProvider()
    expect(storage.name).toBe('LOCAL')

    const key = `tests/unit-${Date.now()}.txt`
    try {
      const saved = await storage.put(`../../${key}`, Buffer.from('hello-orvanta', 'utf8'), 'text/plain')
      expect(saved.key).toBe(key)
      const readBack = await storage.get(key)
      expect(readBack.toString('utf8')).toBe('hello-orvanta')
    } finally {
      if (prevEndpoint !== undefined) process.env.S3_ENDPOINT = prevEndpoint
      await rm(path.join(process.cwd(), 'data', 'uploads', 'tests'), { recursive: true, force: true })
    }
  })

  it('builds capped multi-turn LLM conversation history', () => {
    const history = buildConversationHistory(
      [
        { role: 'USER', content: 'Turn 1' },
        { role: 'TOOL', content: 'Ignored system tool trace' },
        { role: 'ASSISTANT', content: 'Answer 1' },
        { role: 'USER', content: 'X'.repeat(2000) },
      ],
      2,
    )
    expect(history).toHaveLength(2)
    expect(history[0]).toEqual({ role: 'assistant', content: 'Answer 1' })
    expect(history[1].role).toBe('user')
    expect(history[1].content).toHaveLength(1500)
  })
})
