import bcrypt from 'bcryptjs'
import { prisma } from '@/server/db'
import { ALL_PERMISSIONS, SYSTEM_ROLES } from '@/server/domain/rbac'
import { BusinessError } from '@/server/errors'

export interface ProvisionTenantInput {
  companyName: string
  slug?: string
  ownerName: string
  email: string
  password: string
  planCode?: 'STARTER' | 'BUSINESS' | 'PROFESSIONAL' | 'ENTERPRISE'
  valuationMethod?: 'WAC' | 'FIFO'
  phone?: string
  city?: string
}

const DEFAULT_PLANS = [
  { code: 'STARTER', name: 'Starter', maxUsers: 5, maxBranches: 1, aiQuotaMonthly: 0, priceMonthly: 499000, featuresJson: JSON.stringify(['inventory', 'sales', 'reports_basic']) },
  { code: 'BUSINESS', name: 'Business', maxUsers: 25, maxBranches: 5, aiQuotaMonthly: 500, priceMonthly: 1499000, featuresJson: JSON.stringify(['inventory', 'sales', 'purchasing', 'finance', 'ai_assistant', 'branches']) },
  { code: 'PROFESSIONAL', name: 'Professional', maxUsers: 100, maxBranches: 20, aiQuotaMonthly: 2000, priceMonthly: 3999000, featuresJson: JSON.stringify(['inventory', 'sales', 'purchasing', 'finance', 'hr', 'workflow', 'ai_bi', 'reports_advanced']) },
  { code: 'ENTERPRISE', name: 'Enterprise', maxUsers: 100000, maxBranches: 1000, aiQuotaMonthly: 10000, priceMonthly: 9999000, featuresJson: JSON.stringify(['*']) },
] as const

const BASE_COA: { code: string; name: string; type: string; subtype?: string; mapKey?: string }[] = [
  { code: '1-1000', name: 'Kas', type: 'ASSET', subtype: 'CASH', mapKey: 'CASH' },
  { code: '1-1010', name: 'Bank Utama', type: 'ASSET', subtype: 'BANK', mapKey: 'BANK' },
  { code: '1-1100', name: 'Piutang Usaha', type: 'ASSET', subtype: 'AR', mapKey: 'AR' },
  { code: '1-1300', name: 'Persediaan Barang Dagang', type: 'ASSET', subtype: 'INVENTORY', mapKey: 'INVENTORY' },
  { code: '1-1400', name: 'PPN Masukan', type: 'ASSET', subtype: 'TAX', mapKey: 'TAX_IN' },
  { code: '1-5900', name: 'Akumulasi Penyusutan Aset', type: 'ASSET', subtype: 'ACCUM_DEPR', mapKey: 'ACCUM_DEPRECIATION' },
  { code: '2-1000', name: 'Utang Usaha', type: 'LIABILITY', subtype: 'AP', mapKey: 'AP' },
  { code: '2-1100', name: 'PPN Keluaran', type: 'LIABILITY', subtype: 'TAX', mapKey: 'TAX_OUT' },
  { code: '2-2000', name: 'Utang Gaji', type: 'LIABILITY', subtype: 'SALARY', mapKey: 'SALARY_PAYABLE' },
  { code: '3-1000', name: 'Modal Disetor', type: 'EQUITY' },
  { code: '3-3000', name: 'Laba Ditahan', type: 'EQUITY' },
  { code: '4-1000', name: 'Pendapatan Penjualan', type: 'REVENUE', mapKey: 'SALES_REVENUE' },
  { code: '4-1100', name: 'Potongan Penjualan', type: 'REVENUE', mapKey: 'SALES_DISCOUNT' },
  { code: '5-1000', name: 'Harga Pokok Penjualan', type: 'EXPENSE', subtype: 'COGS', mapKey: 'COGS' },
  { code: '5-2000', name: 'Beban Gaji & Tunjangan', type: 'EXPENSE', mapKey: 'SALARY_EXPENSE' },
  { code: '5-2100', name: 'Beban Operasional Umum', type: 'EXPENSE' },
  { code: '5-3000', name: 'Beban Penyusutan Aset', type: 'EXPENSE', mapKey: 'DEPRECIATION_EXPENSE' },
  { code: '5-9000', name: 'Selisih Penyesuaian Persediaan', type: 'EXPENSE', mapKey: 'INVENTORY_ADJUSTMENT' },
]

function slugify(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
}

/**
 * Self-service SaaS tenant onboarding:
 * creates Tenant (14-day TRIAL), Company, central Branch + Warehouse,
 * system Roles, Owner user, full Indonesian COA + AccountMappings, PaymentAccounts & Units.
 */
export async function provisionNewTenant(input: ProvisionTenantInput) {
  const email = input.email.trim().toLowerCase()
  const baseSlug = slugify(input.slug?.trim() || input.companyName)
  if (baseSlug.length < 2) {
    throw new BusinessError('VALIDATION_ERROR', 'Slug atau nama perusahaan minimal 2 karakter alfanumerik')
  }

  const [existingUser, existingTenant] = await Promise.all([
    prisma.user.findUnique({ where: { email }, select: { id: true } }),
    prisma.tenant.findUnique({ where: { slug: baseSlug }, select: { id: true } }),
  ])
  if (existingUser) {
    throw new BusinessError('CONFLICT', 'Email sudah terdaftar')
  }
  if (existingTenant) {
    throw new BusinessError('CONFLICT', `Slug perusahaan "${baseSlug}" sudah digunakan`)
  }

  for (const p of DEFAULT_PLANS) {
    await prisma.subscriptionPlan.upsert({
      where: { code: p.code },
      create: p,
      update: {},
    })
  }

  const targetPlan = await prisma.subscriptionPlan.findUnique({
    where: { code: input.planCode ?? 'BUSINESS' },
  })
  if (!targetPlan) {
    throw new BusinessError('INTERNAL', 'Default subscription plan unavailable')
  }

  const passwordHash = await bcrypt.hash(input.password, 10)
  const trialEndsAt = new Date(Date.now() + 14 * 86400_000)

  return prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.create({
      data: {
        name: input.companyName.trim(),
        slug: baseSlug,
        status: 'TRIAL',
        valuationMethod: input.valuationMethod ?? 'WAC',
        baseCurrency: 'IDR',
      },
    })

    await tx.subscription.create({
      data: {
        tenantId: tenant.id,
        planId: targetPlan.id,
        status: 'TRIAL',
        billingCycle: 'MONTHLY',
        currentPeriodEnd: trialEndsAt,
        trialEndsAt,
      },
    })

    const company = await tx.company.create({
      data: {
        tenantId: tenant.id,
        legalName: input.companyName.trim(),
        brandName: input.companyName.trim(),
        phone: input.phone?.trim() || null,
        city: input.city?.trim() || null,
        email,
        taxRatePercent: 11,
      },
    })

    const branch = await tx.branch.create({
      data: {
        tenantId: tenant.id,
        code: 'B01',
        name: 'Kantor Pusat',
        isCentral: true,
      },
    })

    await tx.warehouse.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        code: 'WH-01',
        name: 'Gudang Utama',
      },
    })

    let ownerRoleId = ''
    for (const [code, def] of Object.entries(SYSTEM_ROLES)) {
      const role = await tx.role.create({
        data: { tenantId: tenant.id, code, name: def.name, isSystem: true },
      })
      if (code === 'OWNER') ownerRoleId = role.id
      const perms = def.permissions === '*' ? ALL_PERMISSIONS : def.permissions
      await tx.rolePermission.createMany({
        data: perms.map((permissionKey) => ({ roleId: role.id, permissionKey })),
      })
    }

    const user = await tx.user.create({
      data: {
        email,
        name: input.ownerName.trim(),
        passwordHash,
      },
    })

    const membership = await tx.tenantUser.create({
      data: { tenantId: tenant.id, userId: user.id },
    })

    await tx.userRole.create({
      data: { userId: membership.id, roleId: ownerRoleId, tenantId: tenant.id },
    })

    let cashAccountId = ''
    let bankAccountId = ''
    for (const def of BASE_COA) {
      const acc = await tx.account.create({
        data: {
          tenantId: tenant.id,
          code: def.code,
          name: def.name,
          type: def.type,
          subtype: def.subtype ?? null,
        },
      })
      if (def.mapKey) {
        await tx.accountMapping.create({
          data: { tenantId: tenant.id, key: def.mapKey, accountId: acc.id },
        })
      }
      if (def.mapKey === 'CASH') cashAccountId = acc.id
      if (def.mapKey === 'BANK') bankAccountId = acc.id
    }

    await tx.paymentAccount.createMany({
      data: [
        { tenantId: tenant.id, code: 'KAS', name: 'Kas Harian', type: 'CASH', accountId: cashAccountId },
        { tenantId: tenant.id, code: 'BANK', name: 'Rekening Bank Utama', type: 'BANK', accountId: bankAccountId },
      ],
    })

    await tx.unit.createMany({
      data: [
        { tenantId: tenant.id, code: 'PCS', name: 'Pieces' },
        { tenantId: tenant.id, code: 'BOX', name: 'Box' },
        { tenantId: tenant.id, code: 'KG', name: 'Kilogram' },
        { tenantId: tenant.id, code: 'L', name: 'Liter' },
      ],
    })

    return { user, tenant, membership, company }
  })
}
