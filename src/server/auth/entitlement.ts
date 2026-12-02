import { prisma } from '@/server/db'
import { BusinessError } from '@/server/errors'

/**
 * Entitlement enforcement backend (FR-015): fitur & kuota berdasarkan plan tenant.
 * dipanggil dari route handler sebelum service.
 */
export interface TenantEntitlement {
  planCode: string
  features: string[] // '*' = semua
  aiQuotaMonthly: number
  maxUsers: number
  maxBranches: number
  aiTokensUsedThisMonth: number
}

const PLAN_FEATURE_LABELS: Record<string, string> = {
  inventory: 'Inventory', sales: 'Sales', purchasing: 'Purchasing', finance: 'Finance',
  reports_basic: 'Laporan dasar', reports_advanced: 'Laporan lanjutan', branches: 'Multi-cabang',
  ai_assistant: 'AI Assistant', ai_bi: 'AI Business Intelligence', hr: 'HR & Payroll',
  workflow: 'Workflow approval', documents: 'Knowledge Base', projects: 'Project management',
}

export async function getEntitlement(tenantId: string): Promise<TenantEntitlement> {
  const sub = await prisma.subscription.findFirst({
    where: { tenantId },
    orderBy: { startedAt: 'desc' },
    include: { plan: true },
  })
  let features: string[] = []
  let planCode = 'BUSINESS'
  let aiQuotaMonthly = 500
  let maxUsers = 25
  let maxBranches = 5
  if (sub) {
    const now = new Date()
    const isSubActive = ['ACTIVE', 'TRIAL'].includes(sub.status) && sub.currentPeriodEnd > now
    planCode = sub.plan.code
    if (isSubActive) {
      aiQuotaMonthly = sub.plan.aiQuotaMonthly
      maxUsers = sub.plan.maxUsers
      maxBranches = sub.plan.maxBranches
      try {
        const parsed = JSON.parse(sub.plan.featuresJson)
        if (Array.isArray(parsed)) features = parsed.map(String)
      } catch { /* default */ }
    } else {
      // Langganan kadaluwarsa / dibatalkan / past due → cabut fitur & kuota
      features = []
      aiQuotaMonthly = 0
      maxUsers = 0
      maxBranches = 0
    }
  }
  const usage = await prisma.aIUsageRecord.aggregate({
    _sum: { tokensIn: true, tokensOut: true },
    where: {
      tenantId,
      createdAt: { gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1) },
    },
  })
  return {
    planCode,
    features,
    aiQuotaMonthly,
    maxUsers,
    maxBranches,
    aiTokensUsedThisMonth: Number((usage._sum.tokensIn ?? 0) + (usage._sum.tokensOut ?? 0)),
  }
}

/** Fitur harus aktif di plan tenant ( '*' = semua fitur). */
export async function requireEntitlement(tenantId: string, featureKey: string) {
  const ent = await getEntitlement(tenantId)
  if (!ent.features.includes('*') && !ent.features.includes(featureKey)) {
    throw new BusinessError(
      'ENTITLEMENT_REQUIRED',
      `Fitur "${PLAN_FEATURE_LABELS[featureKey] ?? featureKey}" memerlukan paket aktif atau upgrade paket (paket Anda: ${ent.planCode}).`,
    )
  }
}

/** Kuota AI bulanan: token terpakai vs kuota plan. */
export async function requireAiQuota(tenantId: string) {
  const ent = await getEntitlement(tenantId)
  if (ent.aiTokensUsedThisMonth >= ent.aiQuotaMonthly * 1000) {
    // kuota disimpan dalam ribuan token agar angka plan masuk akal (500 = 500K token)
    throw new BusinessError(
      'AI_QUOTA_EXCEEDED',
      `Kuota AI bulanan tercapai (${ent.aiTokensUsedThisMonth} token terpakai). Upgrade paket atau tunggu siklus berikutnya.`,
    )
  }
}

/** Batas jumlah user/cabang sesuai plan (dipanggil saat create). */
export async function requireWithinPlanLimits(tenantId: string, kind: 'user' | 'branch') {
  const ent = await getEntitlement(tenantId)
  if (kind === 'user') {
    const count = await prisma.tenantUser.count({ where: { tenantId, isActive: true } })
    if (count >= ent.maxUsers) throw new BusinessError('PLAN_LIMIT', `Batas ${ent.maxUsers} user paket ${ent.planCode} tercapai`)
  } else {
    const count = await prisma.branch.count({ where: { tenantId, isActive: true } })
    if (count >= ent.maxBranches) throw new BusinessError('PLAN_LIMIT', `Batas ${ent.maxBranches} cabang paket ${ent.planCode} tercapai`)
  }
}
