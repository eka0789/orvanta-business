import { createHash, timingSafeEqual } from 'crypto'
import { prisma } from '@/server/db'
import { D } from '@/server/domain/enums'
import { BusinessError } from '@/server/errors'

/**
 * SaaS billing — provider abstraction:
 *  - MANUAL: transfer bank manual (konfirmasi platform admin)
 *  - GATEWAY (Midtrans): signature-verified webhook confirmation
 */
export interface BillingProvider {
  name: string
  createPayment(invoiceId: string, amount: string): Promise<{ reference: string; instructions: string }>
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
    return { paid: true }
  }
}

class MidtransGatewayProvider implements BillingProvider {
  name = 'GATEWAY'
  async createPayment(invoiceId: string, amount: string) {
    return {
      reference: `ORV-${invoiceId.slice(-12).toUpperCase()}`,
      instructions: `Selesaikan pembayaran Rp ${new Intl.NumberFormat('id-ID').format(Math.round(Number(amount)))} melalui Payment Gateway dengan referensi ORV-${invoiceId.slice(-12).toUpperCase()}.`,
    }
  }
  async confirmPayment() {
    return { paid: true }
  }
}

export function verifyMidtransSignature(
  orderId: string,
  statusCode: string,
  grossAmount: string,
  serverKey: string,
  signatureKey: string,
): boolean {
  if (!serverKey || !signatureKey) return false
  const expected = createHash('sha512').update(`${orderId}${statusCode}${grossAmount}${serverKey}`).digest('hex')
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(signatureKey.toLowerCase(), 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

const providers: Record<string, BillingProvider> = {
  MANUAL: new ManualTransferProvider(),
  GATEWAY: new MidtransGatewayProvider(),
}

export function getBillingProvider(name = 'MANUAL'): BillingProvider {
  return providers[name] ?? providers.MANUAL
}

/** Tenant upgrade/downgrade: buat PlatformInvoice PENDING secara atomik dalam transaksi. */
export async function changePlan(tenantId: string, planCode: string, providerName: 'MANUAL' | 'GATEWAY' = 'MANUAL') {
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
        amount: D(plan.priceMonthly), status: 'PENDING', provider: providerName,
      },
    })
    const provider = getBillingProvider(providerName)
    const payment = await provider.createPayment(invoice.id, D(plan.priceMonthly).toFixed(2))
    const updated = await tx.platformInvoice.update({
      where: { id: invoice.id },
      data: { reference: payment.reference },
    })
    return { invoice: updated, instructions: payment.instructions, plan: { code: plan.code, name: plan.name } }
  })
}

/** Konfirmasi pembayaran (platform admin atau webhook gateway): tandai PAID + aktifkan/extend subscription secara atomik. */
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
