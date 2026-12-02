import { prisma } from '@/server/db'
import { D } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'

/**
 * SaaS billing — provider abstraction (ADR): 'MANUAL' transfer (konfirmasi admin),
 * gateway nyata nanti tinggal tambah implementasi. Tidak ada hardcoded credential.
 */
export interface BillingProvider {
  name: string
  /** buat instruksi pembayaran; return payment reference/instruksi untuk tenant */
  createPayment(invoiceId: string, amount: string): Promise<{ reference: string; instructions: string }>
  /** verifikasi pembayaran (gateway: webhook; MANUAL: konfirmasi platform admin) */
  confirmPayment(invoiceId: string, reference?: string): Promise<{ paid: boolean }>
}

class ManualTransferProvider implements BillingProvider {
  name = 'MANUAL'
  async createPayment(invoiceId: string, amount: string) {
    return {
      reference: `MANUAL-${invoiceId.slice(-8).toUpperCase()}`,
      instructions: `Transfer sebesar Rp ${new Intl.NumberFormat('id-ID').format(Math.round(Number(amount)))} ke rekening platform, lalu konfirmasi oleh administrator platform.`,
    }
  }
  async confirmPayment() {
    return { paid: true } // hanya dipanggil dari platform admin
  }
}

const providers: Record<string, BillingProvider> = {
  MANUAL: new ManualTransferProvider(),
}

export function getBillingProvider(name = 'MANUAL'): BillingProvider {
  return providers[name] ?? providers.MANUAL
}

/** Tenant upgrade/downgrade: buat PlatformInvoice PENDING secara atomik dalam transaksi. */
export async function changePlan(tenantId: string, planCode: string) {
  return prisma.$transaction(async (tx) => {
    const plan = await tx.subscriptionPlan.findUnique({ where: { code: planCode } })
    if (!plan || !plan.isActive) throw new BusinessError('NOT_FOUND', 'Plan tidak ditemukan')
    const sub = await tx.subscription.findFirst({ where: { tenantId }, orderBy: { startedAt: 'desc' } })
    if (!sub) throw new BusinessError('NOT_FOUND', 'Subscription tidak ditemukan')

    const pending = await tx.platformInvoice.findFirst({ where: { tenantId, status: 'PENDING' } })
    if (pending) throw new BusinessError('CONFLICT', 'Masih ada invoice platform belum dibayar — lunasi dulu')

    const periodStart = new Date()
    const periodEnd = new Date(periodStart.getTime() + 30 * 86400_000)
    const invoice = await tx.platformInvoice.create({
      data: {
        tenantId, planId: plan.id, periodStart, periodEnd,
        amount: D(plan.priceMonthly), status: 'PENDING', provider: 'MANUAL',
      },
    })
    const provider = getBillingProvider('MANUAL')
    const payment = await provider.createPayment(invoice.id, D(plan.priceMonthly).toFixed(2))
    const updated = await tx.platformInvoice.update({
      where: { id: invoice.id },
      data: { reference: payment.reference },
    })
    return { invoice: updated, instructions: payment.instructions, plan: { code: plan.code, name: plan.name } }
  })
}

/** Konfirmasi pembayaran (platform admin): tandai PAID + aktifkan/extend subscription secara atomik. */
export async function confirmPlatformPayment(invoiceId: string) {
  return prisma.$transaction(async (tx) => {
    const invoice = await tx.platformInvoice.findUnique({ where: { id: invoiceId }, include: { plan: true } })
    if (!invoice) throw new BusinessError('NOT_FOUND', 'Invoice not found')
    if (invoice.status !== 'PENDING') throw new BusinessError('BUSINESS_RULE', `Invoice already ${invoice.status}`)

    const provider = getBillingProvider(invoice.provider)
    const result = await provider.confirmPayment(invoice.id, invoice.reference ?? undefined)
    if (!result.paid) throw new BusinessError('BUSINESS_RULE', 'Payment not confirmed by provider')

    const claimed = await tx.platformInvoice.updateMany({
      where: { id: invoice.id, status: 'PENDING' },
      data: { status: 'PAID', paidAt: new Date() },
    })
    if (claimed.count === 0) throw new BusinessError('BUSINESS_RULE', 'Invoice already processed')

    const sub = await tx.subscription.findFirst({ where: { tenantId: invoice.tenantId }, orderBy: { startedAt: 'desc' } })
    if (sub) {
      const base = sub.currentPeriodEnd > new Date() ? sub.currentPeriodEnd : new Date()
      await tx.subscription.update({
        where: { id: sub.id },
        data: { planId: invoice.planId, status: 'ACTIVE', billingCycle: 'MONTHLY', currentPeriodEnd: new Date(base.getTime() + 30 * 86400_000) },
      })
    } else {
      await tx.subscription.create({
        data: { tenantId: invoice.tenantId, planId: invoice.planId, status: 'ACTIVE', billingCycle: 'MONTHLY', currentPeriodEnd: new Date(Date.now() + 30 * 86400_000) },
      })
    }
    return { paid: true, plan: invoice.plan.code }
  })
}
