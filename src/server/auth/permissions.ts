import { BusinessError } from '@/server/errors'
import type { PermissionKey } from '@/server/domain/rbac'
import type { TenantContext } from '@/server/auth/session'

/** Permission checks — kept free of next/headers so services run in seed/tests too. */
export function requirePermission(ctx: TenantContext, key: PermissionKey) {
  if (!ctx.permissions.has(key)) {
    throw new BusinessError('FORBIDDEN', `Missing permission: ${key}`)
  }
}

export function requireAnyPermission(ctx: TenantContext, keys: PermissionKey[]) {
  if (!keys.some((k) => ctx.permissions.has(k))) {
    throw new BusinessError('FORBIDDEN', `Missing one of permissions: ${keys.join(', ')}`)
  }
}
