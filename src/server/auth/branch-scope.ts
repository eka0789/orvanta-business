import { BusinessError } from '@/server/errors'
import type { TenantContext } from './session'

/** Ensure user has access to a specific branch (when `ctx.branchIds` is non-null). */
export function assertBranchAccess(ctx: TenantContext, branchId: string) {
  if (ctx.branchIds && ctx.branchIds.length > 0 && !ctx.branchIds.includes(branchId)) {
    throw new BusinessError('FORBIDDEN', 'Anda tidak memiliki akses ke cabang ini')
  }
}

/** Build Prisma filter on `warehouse` relation when `ctx.branchIds` restricts user branches. */
export function warehouseBranchWhere(ctx: TenantContext, requestedBranchId?: string) {
  if (requestedBranchId) {
    assertBranchAccess(ctx, requestedBranchId)
    return { warehouse: { branchId: requestedBranchId } }
  }
  if (ctx.branchIds && ctx.branchIds.length > 0) {
    return { warehouse: { branchId: { in: ctx.branchIds } } }
  }
  return {}
}
