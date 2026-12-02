'use client'

/** Typed fetch wrapper for /api/v1 with uniform envelope handling. */
export interface ApiEnvelope<T> {
  ok: boolean
  data?: T
  error?: { code: string; message: string; details?: unknown }
}

export class ApiClientError extends Error {
  code: string
  details?: unknown
  constructor(code: string, message: string, details?: unknown) {
    super(message)
    this.code = code
    this.details = details
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    credentials: 'same-origin',
  })
  let body: ApiEnvelope<T>
  try {
    body = await res.json()
  } catch {
    throw new ApiClientError('INTERNAL', `HTTP ${res.status}`)
  }
  if (!body.ok) {
    if (res.status === 401 && typeof window !== 'undefined' && !window.location.pathname.startsWith('/login') && !window.location.pathname.startsWith('/platform')) {
      // sesi invalid (kedaluwarsa/direvoke): bersihkan cookie httpOnly via logout, lalu ke /login
      try {
        await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'same-origin' })
      } catch { /* abaikan — tetap arahkan ke login */ }
      window.location.href = '/login?expired=1'
    }
    throw new ApiClientError(body.error?.code ?? 'INTERNAL', body.error?.message ?? 'Request failed', body.error?.details)
  }
  return body.data as T
}

export interface Pagination {
  page: number
  pageSize: number
  total: number
}

export function qs(params: Record<string, string | number | undefined | null>): string {
  const u = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') u.set(k, String(v))
  }
  const s = u.toString()
  return s ? `?${s}` : ''
}
