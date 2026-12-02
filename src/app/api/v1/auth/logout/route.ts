import { cookies } from 'next/headers'
import { ok, renderError } from '@/server/api'
import { clearSessionCookie, revokeSession } from '@/server/auth/session'

export async function POST() {
  try {
    const store = await cookies()
    const token = store.get('businessos_session')?.value
    if (token) await revokeSession(token)
    await clearSessionCookie()
    return ok({ loggedOut: true })
  } catch (e) {
    return renderError(e)
  }
}
