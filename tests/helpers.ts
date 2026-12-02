/** Minimal fixtures for business-integrity tests: one tenant, accounts, product, warehouse. */
import { prisma } from '@/server/db'
import bcrypt from 'bcryptjs'
import { ALL_PERMISSIONS, SYSTEM_ROLES, type PermissionKey } from '@/server/domain/rbac'
import type { TenantContext } from '@/server/auth/session'
import { Prisma as P } from '@prisma/client'

export interface Fixture {
  tenantA: TenantContext
  tenantB: TenantContext
  acc: Record<string, string>
  productIdA: string
  productIdB: string
  warehouseIdA: string
  warehouseIdB: string
}

export async function buildFixtures(): Promise<Fixture> {
  // clean in dependency order
  await prisma.approvalAction.deleteMany()
  await prisma.approvalRequest.deleteMany()
  await prisma.approvalStep.deleteMany()
  await prisma.approvalWorkflow.deleteMany()
  await prisma.purchaseRequestItem.deleteMany()
  await prisma.purchaseRequest.deleteMany()
  await prisma.quotationItem.deleteMany()
  await prisma.quotation.deleteMany()
  await prisma.lead.deleteMany()
  await prisma.stockOpnameLine.deleteMany()
  await prisma.stockOpname.deleteMany()
  await prisma.stockAdjustmentLine.deleteMany()
  await prisma.stockAdjustment.deleteMany()
  await prisma.stockTransferLine.deleteMany()
  await prisma.stockTransfer.deleteMany()
  await prisma.overtimeRequest.deleteMany()
  await prisma.leaveRequest.deleteMany()
  await prisma.attendanceRecord.deleteMany()
  await prisma.expense.deleteMany()
  await prisma.budget.deleteMany()
  await prisma.packEntitlement.deleteMany()
  await prisma.passwordResetToken.deleteMany()
  await prisma.department.deleteMany()
  await prisma.bankReconLine.deleteMany()
  await prisma.bankReconciliation.deleteMany()
  await prisma.depreciationRun.deleteMany()
  await prisma.payslip.deleteMany()
  await prisma.payrollPeriod.deleteMany()
  await prisma.employee.deleteMany()
  await prisma.knowledgeChunk.deleteMany()
  await prisma.knowledgeDocument.deleteMany()
  await prisma.task.deleteMany()
  await prisma.platformInvoice.deleteMany()
  await prisma.fixedAsset.deleteMany()
  await prisma.journalLine.deleteMany()
  await prisma.journalEntry.deleteMany()
  await prisma.fiscalPeriod.deleteMany()
  await prisma.accountMapping.deleteMany()
  await prisma.aIToolExecution.deleteMany()
  await prisma.aIMessage.deleteMany()
  await prisma.aIConversation.deleteMany()
  await prisma.aIUsageRecord.deleteMany()
  await prisma.stockMovement.deleteMany()
  await prisma.stockReservation.deleteMany()
  await prisma.stockBalance.deleteMany()
  await prisma.salesReturnItem.deleteMany()
  await prisma.salesReturn.deleteMany()
  await prisma.purchaseReturnItem.deleteMany()
  await prisma.purchaseReturn.deleteMany()
  await prisma.paymentAllocation.deleteMany()
  await prisma.customerPayment.deleteMany()
  await prisma.salesInvoiceItem.deleteMany()
  await prisma.salesInvoice.deleteMany()
  await prisma.supplierPaymentAllocation.deleteMany()
  await prisma.supplierPayment.deleteMany()
  await prisma.supplierInvoiceItem.deleteMany()
  await prisma.supplierInvoice.deleteMany()
  await prisma.goodsReceiptItem.deleteMany()
  await prisma.goodsReceipt.deleteMany()
  await prisma.purchaseOrderItem.deleteMany()
  await prisma.purchaseOrder.deleteMany()
  await prisma.deliveryOrderItem.deleteMany()
  await prisma.deliveryOrder.deleteMany()
  await prisma.salesOrderItem.deleteMany()
  await prisma.salesOrder.deleteMany()
  await prisma.productPrice.deleteMany()
  await prisma.product.deleteMany()
  await prisma.unitConversion.deleteMany()
  await prisma.unit.deleteMany()
  await prisma.productCategory.deleteMany()
  await prisma.customer.deleteMany()
  await prisma.supplier.deleteMany()
  await prisma.warehouse.deleteMany()
  await prisma.branch.deleteMany()
  await prisma.company.deleteMany()
  await prisma.paymentAccount.deleteMany()
  await prisma.account.deleteMany()
  await prisma.idempotencyKey.deleteMany()
  await prisma.documentSequence.deleteMany()
  await prisma.notification.deleteMany()
  await prisma.auditLog.deleteMany()
  await prisma.userRole.deleteMany()
  await prisma.rolePermission.deleteMany()
  await prisma.role.deleteMany()
  await prisma.tenantUser.deleteMany()
  await prisma.userSession.deleteMany()
  await prisma.user.deleteMany()
  await prisma.subscription.deleteMany()
  await prisma.subscriptionPlan.deleteMany()
  await prisma.tenant.deleteMany()

  const passwordHash = await bcrypt.hash('x', 4)
  const tenantA = await prisma.tenant.create({ data: { name: 'Tenant A', slug: 'tenant-a' } })
  const tenantB = await prisma.tenant.create({ data: { name: 'Tenant B', slug: 'tenant-b' } })

  async function makeCtx(tenantId: string, slug: string): Promise<TenantContext> {
    const user = await prisma.user.create({ data: { email: `owner@${slug}.test`, name: 'Owner', passwordHash } })
    const membership = await prisma.tenantUser.create({ data: { tenantId, userId: user.id } })
    const role = await prisma.role.create({ data: { tenantId, code: 'OWNER', name: 'Owner', isSystem: true } })
    for (const p of ALL_PERMISSIONS) {
      await prisma.rolePermission.create({ data: { roleId: role.id, permissionKey: p } })
    }
    await prisma.userRole.create({ data: { userId: membership.id, roleId: role.id, tenantId } })
    return {
      tenantId, tenantName: slug, userId: user.id, tenantUserId: membership.id,
      name: 'Owner', email: user.email, roleCodes: ['OWNER'], roleNames: ['Owner'],
      permissions: new Set(ALL_PERMISSIONS as PermissionKey[]), branchIds: null,
    }
  }

  const ctxA = await makeCtx(tenantA.id, 'tenant-a')
  const ctxB = await makeCtx(tenantB.id, 'tenant-b')

  async function makeOrg(ctx: TenantContext) {
    const branch = await prisma.branch.create({ data: { tenantId: ctx.tenantId, code: 'B1', name: 'HQ' } })
    const wh = await prisma.warehouse.create({ data: { tenantId: ctx.tenantId, branchId: branch.id, code: 'WH-1', name: 'Gudang Utama' } })
    const acc: Record<string, string> = {}
    const defs: [string, string, string, string?][] = [
      ['CASH', '1-1000', 'Kas', 'ASSET'], ['AR', '1-1100', 'Piutang', 'ASSET'],
      ['INVENTORY', '1-1300', 'Persediaan', 'ASSET'], ['TAX_IN', '1-1400', 'PPN Masukan', 'ASSET'],
      ['AP', '2-1000', 'Utang Usaha', 'LIABILITY'], ['TAX_OUT', '2-1100', 'PPN Keluaran', 'LIABILITY'],
      ['REVENUE', '4-1000', 'Pendapatan', 'REVENUE'], ['COGS', '5-1000', 'HPP', 'EXPENSE'],
      ['INV_ADJ', '5-9000', 'Selisih Persediaan', 'EXPENSE'],
    ]
    for (const [key, code, name, type] of defs) {
      const a = await prisma.account.create({ data: { tenantId: ctx.tenantId, code, name, type: type! } })
      acc[key] = a.id
    }
    for (const [key, accountId] of Object.entries({ SALES_REVENUE: acc.REVENUE, AR: acc.AR, INVENTORY: acc.INVENTORY, COGS: acc.COGS, AP: acc.AP, TAX_OUT: acc.TAX_OUT, TAX_IN: acc.TAX_IN, CASH: acc.CASH, BANK: acc.CASH, INVENTORY_ADJUSTMENT: acc.INV_ADJ })) {
      await prisma.accountMapping.create({ data: { tenantId: ctx.tenantId, key, accountId } })
    }
    const product = await prisma.product.create({
      data: { tenantId: ctx.tenantId, code: 'P-001', name: 'Produk Test', baseUnitId: (await prisma.unit.create({ data: { tenantId: ctx.tenantId, code: 'PCS', name: 'Pieces' } })).id, type: 'GOODS', defaultPrice: 11000 },
    })
    return { wh, acc, product }
  }

  const orgA = await makeOrg(ctxA)
  const orgB = await makeOrg(ctxB)
  void SYSTEM_ROLES

  return {
    tenantA: ctxA, tenantB: ctxB,
    acc: orgA.acc,
    productIdA: orgA.product.id, productIdB: orgB.product.id,
    warehouseIdA: orgA.wh.id, warehouseIdB: orgB.wh.id,
  }
}

export const D = (v: string | number | P.Decimal) => new P.Decimal(v)
