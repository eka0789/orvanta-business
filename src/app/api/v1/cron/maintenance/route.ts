import { NextRequest } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { ok, fail, renderError } from '@/server/api'
import { getPlatformAdminSession } from '@/server/auth/session'
import { runMaintenanceJobs } from '@/server/services/maintenance-service'
import { logInfo } from '@/server/logger'

function hasValidCronSecret(req: NextRequest): boolean {
  const expected = process.env.CRON_SECRET?.trim()
  if (!expected) return false
  const auth = req.headers.get('authorization') ?? ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  if (!token) return false
  const a = Buffer.from(token, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

export const POST = async (req: NextRequest) => {
  try {
    const secretOk = hasValidCronSecret(req)
    const admin = secretOk ? null : await getPlatformAdminSession()
    if (!secretOk && !admin) {
      return fail('UNAUTHORIZED', 'Cron authorization required', 401)
    }

    const summary = await runMaintenanceJobs()
    logInfo('Background maintenance executed', { ...summary, by: admin?.email ?? 'cron' })
    return ok(summary)
  } catch (e) {
    return renderError(e)
  }
}
