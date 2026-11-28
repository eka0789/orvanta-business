import { prisma } from '@/server/db'
import { D } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'
import type { TenantContext } from '@/server/auth/session'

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

/** Tenant upgrade/downgrade: buat PlatformInvoice PENDING untuk sisa periode berjalan. */
export async function changePlan(tenantId: string, planCode: string) {
  const plan = await prisma.subscriptionPlan.findUnique({ where: { code: planCode } })
  if (!plan || !plan.isActive) throw new BusinessError('NOT_FOUND', 'Plan tidak ditemukan')
  const sub = await prisma.subscription.findFirst({ where: { tenantId }, orderBy: { startedAt: 'desc' } })
  if (!sub) throw new BusinessError('NOT_FOUND', 'Subscription tidak ditemukan')

  const pending = await prisma.platformInvoice.findFirst({ where: { tenantId, status: 'PENDING' } })
  if (pending) throw new BusinessError('CONFLICT', 'Masih ada invoice platform belum dibayar — lunasi dulu')

  const periodStart = new Date()
  const periodEnd = new Date(periodStart.getTime() + 30 * 86400_000)
  const invoice = await prisma.platformInvoice.create({
    data: {
      tenantId, planId: plan.id, periodStart, periodEnd,
      amount: D(plan.priceMonthly), status: 'PENDING', provider: 'MANUAL',
    },
  })
  const provider = getBillingProvider('MANUAL')
  const payment = await provider.createPayment(invoice.id, D(plan.priceMonthly).toFixed(2))
  await prisma.platformInvoice.update({ where: { id: invoice.id }, data: { reference: payment.reference } })
  return { invoice: { ...invoice, reference: payment.reference }, instructions: payment.instructions, plan: { code: plan.code, name: plan.name } }
}

/** Konfirmasi pembayaran (platform admin): tandai PAID + aktifkan/extend subscription. */
export async function confirmPlatformPayment(invoiceId: string) {
  const invoice = await prisma.platformInvoice.findUnique({ where: { id: invoiceId }, include: { plan: true } })
  if (!invoice) throw new BusinessError('NOT_FOUND', 'Invoice not found')
  if (invoice.status !== 'PENDING') throw new BusinessError('BUSINESS_RULE', `Invoice already ${invoice.status}`)

  const provider = getBillingProvider(invoice.provider)
  const result = await provider.confirmPayment(invoice.id, invoice.reference ?? undefined)
  if (!result.paid) throw new BusinessError('BUSINESS_RULE', 'Payment not confirmed by provider')

  await prisma.platformInvoice.update({ where: { id: invoice.id }, data: { status: 'PAID', paidAt: new Date() } })

  const sub = await prisma.subscription.findFirst({ where: { tenantId: invoice.tenantId }, orderBy: { startedAt: 'desc' } })
  if (sub) {
    const base = sub.currentPeriodEnd > new Date() ? sub.currentPeriodEnd : new Date()
    await prisma.subscription.update({
      where: { id: sub.id },
      data: { planId: invoice.planId, status: 'ACTIVE', billingCycle: 'MONTHLY', currentPeriodEnd: new Date(base.getTime() + 30 * 86400_000) },
    })
  } else {
    await prisma.subscription.create({
      data: { tenantId: invoice.tenantId, planId: invoice.planId, status: 'ACTIVE', billingCycle: 'MONTHLY', currentPeriodEnd: new Date(Date.now() + 30 * 86400_000) },
    })
  }
  return { paid: true, plan: invoice.plan.code }
}
