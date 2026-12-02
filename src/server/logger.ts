export interface LogContext {
  requestId?: string
  tenantId?: string
  userId?: string
  path?: string
  method?: string
  status?: number
  durationMs?: number
  [key: string]: unknown
}

export function logInfo(message: string, ctx?: LogContext) {
  console.log(JSON.stringify({ level: 'info', ts: new Date().toISOString(), message, ...ctx }))
}

export function logError(message: string, err: unknown, ctx?: LogContext) {
  const errObj = err instanceof Error
    ? { name: err.name, message: err.message, stack: process.env.NODE_ENV === 'production' ? undefined : err.stack }
    : { message: String(err) }
  const payload = { level: 'error', ts: new Date().toISOString(), message, error: errObj, ...ctx }
  console.error(JSON.stringify(payload))

  const webhook = process.env.ERROR_WEBHOOK_URL?.trim()
  if (webhook) {
    fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => { /* best-effort alert */ })
  }
}
