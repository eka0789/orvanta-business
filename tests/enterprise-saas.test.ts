import { describe, it, expect, beforeAll } from 'vitest'
import { NextRequest } from 'next/server'
import { rm } from 'fs/promises'
import path from 'path'
import { prisma } from '@/server/db'
import { buildFixtures, type Fixture } from './helpers'
import { assertTrustedOrigin } from '@/server/api'
import { provisionNewTenant } from '@/server/services/tenant-provisioning'
import { runMaintenanceJobs } from '@/server/services/maintenance-service'
import { importRecords, parseImportBuffer } from '@/server/services/import-service'
import { ingestDocument } from '@/server/services/document-service'
import { getStorageProvider } from '@/server/services/storage'
import { BusinessError } from '@/server/errors'

let fx: Fixture

beforeAll(async () => {
  fx = await buildFixtures()
})

describe('Enterprise SaaS capabilities', () => {
  it('enforces Origin host matching on mutating requests (CSRF defense-in-depth)', () => {
    const getReq = new NextRequest('http://localhost:3100/api/v1/products', {
      method: 'GET',
      headers: { host: 'localhost:3100', origin: 'https://evil.example' },
    })
    expect(() => assertTrustedOrigin(getReq)).not.toThrow()

    const sameOriginPost = new NextRequest('http://localhost:3100/api/v1/products', {
      method: 'POST',
      headers: { host: 'localhost:3100', origin: 'http://localhost:3100' },
    })
    expect(() => assertTrustedOrigin(sameOriginPost)).not.toThrow()

    const noOriginPost = new NextRequest('http://localhost:3100/api/v1/products', {
      method: 'POST',
      headers: { host: 'localhost:3100' },
    })
    expect(() => assertTrustedOrigin(noOriginPost)).not.toThrow()

    const crossOriginPost = new NextRequest('http://localhost:3100/api/v1/products', {
      method: 'POST',
      headers: { host: 'localhost:3100', origin: 'https://attacker.evil' },
    })
    expect(() => assertTrustedOrigin(crossOriginPost)).toThrow(BusinessError)
  })

  it('provisions a full self-service SaaS tenant with COA, mappings, roles, branch & warehouse', async () => {
    const email = `founder-${Date.now()}@saas-test.id`
    const slug = `pt-saas-${Date.now()}`
    const created = await provisionNewTenant({
      companyName: 'PT Enterprise Mandiri',
      slug,
      ownerName: 'Andi Founder',
      email,
      password: 'PasswordKu#123',
      valuationMethod: 'FIFO',
      city: 'Bandung',
    })

    expect(created.tenant.slug).toBe(slug)
    expect(created.tenant.status).toBe('TRIAL')
    expect(created.tenant.valuationMethod).toBe('FIFO')

    const [coaCount, mappingCount, roleCount, warehouseCount, sub] = await Promise.all([
      prisma.account.count({ where: { tenantId: created.tenant.id } }),
      prisma.accountMapping.count({ where: { tenantId: created.tenant.id } }),
      prisma.role.count({ where: { tenantId: created.tenant.id } }),
      prisma.warehouse.count({ where: { tenantId: created.tenant.id } }),
      prisma.subscription.findFirst({ where: { tenantId: created.tenant.id } }),
    ])

    expect(coaCount).toBe(18)
    expect(mappingCount).toBe(15)
    expect(roleCount).toBeGreaterThanOrEqual(10)
    expect(warehouseCount).toBe(1)
    expect(sub?.status).toBe('TRIAL')

    await expect(
      provisionNewTenant({
        companyName: 'Duplicate Company',
        slug: `${slug}-other`,
        ownerName: 'Other',
        email,
        password: 'PasswordKu#123',
      }),
    ).rejects.toThrow(BusinessError)
  })

  it('runs maintenance jobs idempotently: purges expired rows, expires subscriptions & deduplicates AR reminders', async () => {
    const now = new Date()
    const oldDate = new Date(now.getTime() - 10 * 86400_000)
    const pastDate = new Date(now.getTime() - 2 * 86400_000)

    const plan = await prisma.subscriptionPlan.upsert({
      where: { code: 'BUSINESS' },
      create: { code: 'BUSINESS', name: 'Business', maxUsers: 25, maxBranches: 5, aiQuotaMonthly: 500, priceMonthly: 1499000, featuresJson: '["*"]' },
      update: {},
    })

    await Promise.all([
      prisma.userSession.create({
        data: { userId: fx.tenantA.userId, tenantId: fx.tenantA.tenantId, tokenHash: `expired-${Date.now()}`, expiresAt: oldDate },
      }),
      prisma.idempotencyKey.create({
        data: { tenantId: fx.tenantA.tenantId, key: `idem-${Date.now()}`, endpoint: '/test', status: 'DONE', createdAt: oldDate },
      }),
      prisma.passwordResetToken.create({
        data: { userId: fx.tenantA.userId, tokenHash: `rst-${Date.now()}`, expiresAt: pastDate },
      }),
      prisma.subscription.create({
        data: { tenantId: fx.tenantA.tenantId, planId: plan.id, status: 'ACTIVE', currentPeriodEnd: pastDate },
      }),
    ])

    const customer = await prisma.customer.create({
      data: { tenantId: fx.tenantA.tenantId, code: `C-MAINT-${Date.now()}`, name: 'PT Telat Bayar' },
    })
    await prisma.salesInvoice.create({
      data: {
        tenantId: fx.tenantA.tenantId,
        code: `INV-MAINT-${Date.now()}`,
        customerId: customer.id,
        invoiceDate: oldDate,
        dueDate: pastDate,
        status: 'POSTED',
        total: 1_500_000,
        createdBy: fx.tenantA.userId,
      },
    })

    const run1 = await runMaintenanceJobs({ tenantId: fx.tenantA.tenantId, now })
    expect(run1.sessionsDeleted).toBeGreaterThanOrEqual(1)
    expect(run1.idempotencyDeleted).toBeGreaterThanOrEqual(1)
    expect(run1.resetTokensDeleted).toBeGreaterThanOrEqual(1)
    expect(run1.subscriptionsPastDue).toBeGreaterThanOrEqual(1)
    expect(run1.arRemindersCreated).toBe(1)

    // Second run must NOT duplicate overdue reminders within 24h
    const run2 = await runMaintenanceJobs({ tenantId: fx.tenantA.tenantId, now })
    expect(run2.arRemindersCreated).toBe(0)
  })

  it('parses CSV buffers and performs bulk upsert imports with per-row error reporting', async () => {
    const csv = [
      'code,name,type,baseUnitCode,defaultPrice',
      '"IMP-01","Barang Import Satu, Spesial",GOODS,PCS,15000',
      ',Baris Tanpa Kode,GOODS,PCS,10000',
    ].join('\n')

    const parsed = await parseImportBuffer(Buffer.from(csv, 'utf8'), 'products.csv')
    expect(parsed).toHaveLength(2)
    expect(parsed[0].name).toBe('Barang Import Satu, Spesial')

    const firstPass = await importRecords(fx.tenantA, 'products', parsed)
    expect(firstPass.created).toBe(1)
    expect(firstPass.updated).toBe(0)
    expect(firstPass.failed).toBe(1)
    expect(firstPass.errors[0].row).toBe(3)

    const secondPass = await importRecords(fx.tenantA, 'products', [
      { code: 'IMP-01', name: 'Barang Import Satu Updated', defaultPrice: 18000 },
    ])
    expect(secondPass.created).toBe(0)
    expect(secondPass.updated).toBe(1)

    const custSummary = await importRecords(fx.tenantA, 'customers', [
      { code: 'C-IMP-01', name: 'Toko Import', creditLimit: 5000000 },
    ])
    expect(custSummary.created).toBe(1)
  })

  it('persists storageKey on KnowledgeDocument for binary file retrieval', async () => {
    const storage = getStorageProvider()
    const key = `tenants/${fx.tenantA.tenantId}/docs/test-${Date.now()}.txt`
    try {
      await storage.put(key, Buffer.from('SOP Penyimpanan Dokumen Enterprise Orvanta Business', 'utf8'), 'text/plain')
      const doc = await prisma.$transaction((tx) =>
        ingestDocument(tx, fx.tenantA, {
          title: 'SOP Enterprise Dokumen',
          content: 'SOP Penyimpanan Dokumen Enterprise Orvanta Business untuk pengujian storage.',
          sourceType: 'UPLOAD',
          fileName: 'sop-enterprise.txt',
          mimeType: 'text/plain',
          sizeBytes: 51,
          storageKey: key,
        }),
      )
      const persisted = await prisma.knowledgeDocument.findUnique({ where: { id: doc.id } })
      expect(persisted?.storageKey).toBe(key)
      const buf = await storage.get(persisted!.storageKey!)
      expect(buf.toString('utf8')).toContain('Orvanta Business')
    } finally {
      await rm(path.join(process.cwd(), 'data', 'uploads', 'tenants', fx.tenantA.tenantId), { recursive: true, force: true })
    }
  })
})
