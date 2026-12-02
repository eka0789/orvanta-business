/**
 * Mailer abstraction (FR-001):
 *  - CONSOLE (default dev): log email to stdout
 *  - RESEND (MAILER=RESEND): Resend REST API (RESEND_API_KEY + MAIL_FROM)
 *  - WEBHOOK (MAILER=WEBHOOK): generic HTTP email relay (MAIL_WEBHOOK_URL + optional MAIL_WEBHOOK_SECRET)
 */
export interface Mailer {
  name: string
  send(to: string, subject: string, body: string): Promise<{ delivered: boolean; devToken?: string }>
}

class ConsoleMailer implements Mailer {
  name = 'CONSOLE'
  async send(to: string, subject: string, body: string) {
    console.log(`[mailer:CONSOLE] to=${to} subject="${subject}"\n${body}`)
    return { delivered: true }
  }
}

class ResendMailer implements Mailer {
  name = 'RESEND'
  async send(to: string, subject: string, body: string) {
    const apiKey = process.env.RESEND_API_KEY?.trim()
    const from = process.env.MAIL_FROM?.trim() || 'Orvanta Business <noreply@orvanta.business>'
    if (!apiKey) throw new Error('RESEND_API_KEY is required when MAILER=RESEND')
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: [to], subject, text: body }),
    })
    if (!res.ok) {
      const msg = await res.text().catch(() => res.statusText)
      throw new Error(`Resend API error (${res.status}): ${msg}`)
    }
    return { delivered: true }
  }
}

class WebhookMailer implements Mailer {
  name = 'WEBHOOK'
  async send(to: string, subject: string, body: string) {
    const url = process.env.MAIL_WEBHOOK_URL?.trim()
    if (!url) throw new Error('MAIL_WEBHOOK_URL is required when MAILER=WEBHOOK')
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (process.env.MAIL_WEBHOOK_SECRET) {
      headers['X-Mailer-Secret'] = process.env.MAIL_WEBHOOK_SECRET
    }
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ to, subject, text: body, from: process.env.MAIL_FROM ?? undefined }),
    })
    if (!res.ok) {
      throw new Error(`Webhook mailer failed (${res.status})`)
    }
    return { delivered: true }
  }
}

const mailers: Record<string, Mailer> = {
  CONSOLE: new ConsoleMailer(),
  RESEND: new ResendMailer(),
  WEBHOOK: new WebhookMailer(),
}

export function getMailer(): Mailer {
  const key = (process.env.MAILER ?? 'CONSOLE').toUpperCase()
  return mailers[key] ?? mailers.CONSOLE
}
