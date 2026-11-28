import { cookies } from 'next/headers'
import { ok } from '@/server/api'
import { clearSessionCookie, revokeSession } from '@/server/auth/session'

export async function POST() {
  const store = await cookies()
  const token = store.get('businessos_session')?.value
  if (token) await revokeSession(token)
  await clearSessionCookie()
  return ok({ loggedOut: true })
}
