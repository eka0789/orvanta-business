import { NextRequest } from 'next/server'
import { z } from 'zod'
import { ok, fail, parseBody, renderError, audit } from '@/server/api'
import { prisma } from '@/server/db'
import { confirmPlatformPayment, verifyMidtransSignature } from '@/server/services/billing-service'

const webhookSchema = z.object({
  order_id: z.string().min(1),
  status_code: z.string().min(1),
  gross_amount: z.string().min(1),
  signature_key: z.string().min(1),
  transaction_status: z.string().min(1),
})

/** Midtrans/Gateway payment webhook with SHA-512 signature verification. */
export async function POST(req: NextRequest) {
  try {
    const serverKey = process.env.MIDTRANS_SERVER_KEY?.trim()
    if (!serverKey) {
      return fail('INTERNAL', 'Payment gateway webhook is not configured', 503)
    }

    const body = await parseBody(req, webhookSchema)
    const valid = verifyMidtransSignature(
      body.order_id,
      body.status_code,
      body.gross_amount,
      serverKey,
      body.signature_key,
    )
    if (!valid) {
      return fail('UNAUTHORIZED', 'Invalid gateway signature', 401)
    }

    const invoice = await prisma.platformInvoice.findFirst({
      where: { OR: [{ reference: body.order_id }, { id: body.order_id }] },
    })
    if (!invoice) return fail('NOT_FOUND', 'Platform invoice not found', 404)

    if (['settlement', 'capture'].includes(body.transaction_status)) {
      if (invoice.status === 'PENDING') {
        const res = await confirmPlatformPayment(invoice.id)
        await audit(null, 'GATEWAY_PAYMENT_CONFIRMED', 'PlatformInvoice', invoice.id, { orderId: body.order_id })
        return ok({ processed: true, ...res })
      }
      return ok({ processed: false, status: invoice.status })
    }

    if (['cancel', 'deny', 'expire'].includes(body.transaction_status) && invoice.status === 'PENDING') {
      await prisma.platformInvoice.update({ where: { id: invoice.id }, data: { status: 'CANCELLED' } })
      await audit(null, 'GATEWAY_PAYMENT_CANCELLED', 'PlatformInvoice', invoice.id, { orderId: body.order_id })
    }

    return ok({ acknowledged: true, transactionStatus: body.transaction_status })
  } catch (e) {
    return renderError(e)
  }
}
