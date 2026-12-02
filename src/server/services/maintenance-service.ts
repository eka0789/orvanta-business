import { prisma } from '@/server/db'
import { D } from '@/server/domain/enums'

export interface MaintenanceSummary {
  sessionsDeleted: number
  idempotencyDeleted: number
  resetTokensDeleted: number
  subscriptionsPastDue: number
  arRemindersCreated: number
  apRemindersCreated: number
}

/**
 * Jalankan tugas pemeliharaan latar belakang secara idempoten:
 * 1. Bersihkan sesi/token kedaluwarsa (> 7 hari) dan IdempotencyKey kadaluwarsa
 * 2. Tandai Subscription aktif yang lewat currentPeriodEnd menjadi PAST_DUE
 * 3. Buat notifikasi AR/AP jatuh tempo terdeduplikasi (maks 1 per faktur / 24 jam)
 */
export async function runMaintenanceJobs(options?: { tenantId?: string; now?: Date }): Promise<MaintenanceSummary> {
  const now = options?.now ?? new Date()
  const sessionCutoff = new Date(now.getTime() - 7 * 86400_000)
  const reminderCutoff = new Date(now.getTime() - 24 * 3600_000)
  const tenantFilter = options?.tenantId ? { tenantId: options.tenantId } : {}

  const [sessionsRes, idempRes, resetRes, subRes] = await Promise.all([
    prisma.userSession.deleteMany({
      where: {
        ...tenantFilter,
        OR: [
          { expiresAt: { lt: sessionCutoff } },
          { revokedAt: { lt: sessionCutoff } },
        ],
      },
    }),
    prisma.idempotencyKey.deleteMany({
      where: {
        ...tenantFilter,
        createdAt: { lt: sessionCutoff },
      },
    }),
    prisma.passwordResetToken.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: now } },
          { usedAt: { not: null } },
        ],
      },
    }),
    prisma.subscription.updateMany({
      where: {
        ...tenantFilter,
        status: 'ACTIVE',
        currentPeriodEnd: { lt: now },
      },
      data: { status: 'PAST_DUE' },
    }),
  ])

  const [overdueAr, overdueAp] = await Promise.all([
    prisma.salesInvoice.findMany({
      where: {
        ...tenantFilter,
        status: { in: ['POSTED', 'PARTIALLY_PAID'] },
        dueDate: { lt: now },
      },
      include: { customer: { select: { name: true } } },
      take: 200,
    }),
    prisma.supplierInvoice.findMany({
      where: {
        ...tenantFilter,
        status: { in: ['POSTED', 'PARTIALLY_PAID'] },
        dueDate: { lt: now },
      },
      include: { supplier: { select: { name: true } } },
      take: 200,
    }),
  ])

  const tenantIds = [...new Set([...overdueAr.map((x) => x.tenantId), ...overdueAp.map((x) => x.tenantId)])]
  const recipientByTenant = new Map<string, string>()

  if (tenantIds.length > 0) {
    const members = await prisma.tenantUser.findMany({
      where: { tenantId: { in: tenantIds }, isActive: true },
      orderBy: { id: 'asc' },
      select: { tenantId: true, userId: true },
    })
    for (const m of members) {
      if (!recipientByTenant.has(m.tenantId)) recipientByTenant.set(m.tenantId, m.userId)
    }
  }

  let arRemindersCreated = 0
  let apRemindersCreated = 0

  for (const inv of overdueAr) {
    const outstanding = D(inv.total).minus(D(inv.paidAmount)).minus(D(inv.returnedAmount ?? 0))
    if (outstanding.lte(0)) continue
    const userId = recipientByTenant.get(inv.tenantId)
    if (!userId) continue
    const link = `/sales/invoices?search=${encodeURIComponent(inv.code)}`
    const existing = await prisma.notification.findFirst({
      where: { tenantId: inv.tenantId, type: 'AR_OVERDUE', link, createdAt: { gte: reminderCutoff } },
      select: { id: true },
    })
    if (existing) continue

    await prisma.notification.create({
      data: {
        tenantId: inv.tenantId,
        userId,
        type: 'AR_OVERDUE',
        title: `Piutang Jatuh Tempo: ${inv.code}`,
        body: `${inv.customer.name} — sisa Rp ${outstanding.toFixed(0)}`,
        link,
      },
    })
    arRemindersCreated += 1
  }

  for (const inv of overdueAp) {
    const outstanding = D(inv.total).minus(D(inv.paidAmount)).minus(D(inv.returnedAmount ?? 0))
    if (outstanding.lte(0)) continue
    const userId = recipientByTenant.get(inv.tenantId)
    if (!userId) continue
    const link = `/purchases/invoices?search=${encodeURIComponent(inv.code)}`
    const existing = await prisma.notification.findFirst({
      where: { tenantId: inv.tenantId, type: 'AP_OVERDUE', link, createdAt: { gte: reminderCutoff } },
      select: { id: true },
    })
    if (existing) continue

    await prisma.notification.create({
      data: {
        tenantId: inv.tenantId,
        userId,
        type: 'AP_OVERDUE',
        title: `Utang Jatuh Tempo: ${inv.code}`,
        body: `${inv.supplier.name} — sisa Rp ${outstanding.toFixed(0)}`,
        link,
      },
    })
    apRemindersCreated += 1
  }

  return {
    sessionsDeleted: sessionsRes.count,
    idempotencyDeleted: idempRes.count,
    resetTokensDeleted: resetRes.count,
    subscriptionsPastDue: subRes.count,
    arRemindersCreated,
    apRemindersCreated,
  }
}
