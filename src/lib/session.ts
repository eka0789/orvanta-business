'use client'

import { useQuery } from '@tanstack/react-query'
import { api } from './api'

export interface SessionInfo {
  isPlatformAdmin?: boolean
  user: { id: string; name: string; email: string }
  roles: string[]
  roleNames: string[]
  permissions: string[]
  tenant: { id: string; name: string; valuationMethod?: string; aiEnabled?: boolean }
  company: { legalName: string; brandName?: string | null; city?: string | null } | null
  branches: { id: string; code: string; name: string; isCentral: boolean }[]
}

export function useSession() {
  return useQuery({
    queryKey: ['session'],
    queryFn: () => api<SessionInfo>('/auth/me'),
    staleTime: 60_000,
  })
}

/** Frontend-only cosmetic check — real enforcement is server-side RBAC. */
export function useCan() {
  const { data } = useSession()
  const perms = new Set(data?.permissions ?? [])
  return (permission: string) => perms.has(permission)
}
