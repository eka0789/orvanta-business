/**
 * RBAC definitions — single source of truth.
 * Permission format: module.entity.action
 * Backend ALWAYS enforces (requirePermission); frontend `can()` is cosmetic only.
 */

export const PERMISSION_KEYS = [
  // dashboard
  'dashboard.view',
  // products
  'products.view', 'products.create', 'products.update', 'products.delete', 'products.export',
  'inventory.view', 'inventory.operation', 'inventory.adjust.approve', 'inventory.export',
  // sales
  'sales.view', 'sales.order.create', 'sales.order.update', 'sales.delivery.post',
  'sales.invoice.create', 'sales.invoice.post', 'sales.payment.create', 'sales.payment.post',
  'sales.approve', 'sales.export',
  // purchasing
  'purchasing.view', 'purchasing.pr.create', 'purchasing.pr.approve', 'purchasing.order.create',
  'purchasing.order.approve', 'purchasing.receipt.post', 'purchasing.invoice.create',
  'purchasing.invoice.post', 'purchasing.payment.create', 'purchasing.payment.post', 'purchasing.export',
  // finance
  'finance.view', 'finance.journal.create', 'finance.journal.post', 'finance.journal.reverse',
  'finance.paymentaccount.manage', 'finance.export',
  // approvals
  'approvals.view', 'approvals.decide',
  // settings / org
  'settings.view', 'settings.manage', 'users.manage', 'roles.manage',
  // hr
  'hr.view', 'hr.manage',
  // documents / knowledge base
  'documents.view', 'documents.manage',
  // billing (tenant self-service)
  'billing.manage',
  // crm placeholder
  'crm.view',
  // ai
  'ai.use',
] as const
export type PermissionKey = (typeof PERMISSION_KEYS)[number]

export const ALL_PERMISSIONS = [...PERMISSION_KEYS] as PermissionKey[]

const VIEW_ALL: PermissionKey[] = ALL_PERMISSIONS.filter((p) => p.endsWith('.view') || p.endsWith('.export'))

/** System roles and their permission sets. */
export const SYSTEM_ROLES: Record<string, { name: string; permissions: PermissionKey[] | '*' }> = {
  OWNER: { name: 'Company Owner', permissions: '*' },
  DIRECTOR: { name: 'Director', permissions: [...VIEW_ALL, 'sales.approve', 'purchasing.pr.approve', 'purchasing.order.approve', 'approvals.decide'] },
  GENERAL_MANAGER: {
    name: 'General Manager',
    permissions: [...VIEW_ALL, 'sales.approve', 'purchasing.pr.approve', 'purchasing.order.approve', 'inventory.adjust.approve', 'approvals.decide'],
  },
  BRANCH_MANAGER: {
    name: 'Branch Manager',
    permissions: [
      'dashboard.view', 'products.view', 'inventory.view', 'inventory.operation', 'inventory.adjust.approve',
      'sales.view', 'sales.order.create', 'sales.order.update', 'sales.delivery.post',
      'sales.invoice.create', 'sales.approve', 'purchasing.view', 'purchasing.pr.create', 'purchasing.pr.approve',
      'approvals.view', 'approvals.decide', 'sales.export', 'inventory.export',
    ],
  },
  FINANCE_MANAGER: {
    name: 'Finance Manager',
    permissions: [
      'dashboard.view', 'products.view', 'inventory.view', 'sales.view', 'purchasing.view',
      'finance.view', 'finance.journal.create', 'finance.journal.post', 'finance.journal.reverse',
      'finance.paymentaccount.manage', 'sales.payment.create', 'sales.payment.post',
      'purchasing.payment.create', 'purchasing.payment.post', 'purchasing.invoice.create', 'purchasing.invoice.post',
      'approvals.view', 'approvals.decide', 'finance.export', 'sales.export', 'purchasing.export', 'inventory.export',
    ],
  },
  FINANCE_STAFF: {
    name: 'Finance Staff',
    permissions: [
      'dashboard.view', 'products.view', 'inventory.view', 'sales.view', 'purchasing.view',
      'finance.view', 'finance.journal.create', 'sales.payment.create', 'purchasing.payment.create',
      'purchasing.invoice.create', 'finance.export',
    ],
  },
  SALES_MANAGER: {
    name: 'Sales Manager',
    permissions: [
      'dashboard.view', 'products.view', 'inventory.view', 'crm.view',
      'sales.view', 'sales.order.create', 'sales.order.update', 'sales.delivery.post',
      'sales.invoice.create', 'sales.invoice.post', 'sales.approve', 'sales.export',
      'purchasing.view', 'approvals.view',
    ],
  },
  SALES_STAFF: {
    name: 'Sales Staff',
    permissions: ['dashboard.view', 'products.view', 'inventory.view', 'crm.view', 'sales.view', 'sales.order.create', 'sales.order.update', 'sales.invoice.create'],
  },
  PURCHASING_MANAGER: {
    name: 'Purchasing Manager',
    permissions: [
      'dashboard.view', 'products.view', 'inventory.view',
      'purchasing.view', 'purchasing.pr.create', 'purchasing.pr.approve', 'purchasing.order.create',
      'purchasing.order.approve', 'purchasing.receipt.post', 'purchasing.invoice.create', 'purchasing.export', 'approvals.view',
    ],
  },
  PURCHASING_STAFF: {
    name: 'Purchasing Staff',
    permissions: ['dashboard.view', 'products.view', 'inventory.view', 'purchasing.view', 'purchasing.pr.create', 'purchasing.order.create', 'purchasing.invoice.create'],
  },
  WAREHOUSE_MANAGER: {
    name: 'Warehouse Manager',
    permissions: [
      'dashboard.view', 'products.view', 'inventory.view', 'inventory.operation', 'inventory.adjust.approve',
      'sales.view', 'sales.delivery.post', 'purchasing.view', 'purchasing.receipt.post', 'inventory.export',
    ],
  },
  WAREHOUSE_STAFF: {
    name: 'Warehouse Staff',
    permissions: ['dashboard.view', 'products.view', 'inventory.view', 'inventory.operation', 'sales.delivery.post', 'purchasing.receipt.post'],
  },
  AUDITOR: { name: 'Auditor', permissions: VIEW_ALL },
  HR_MANAGER: {
    name: 'HR Manager',
    permissions: ['dashboard.view', 'hr.view', 'hr.manage', 'settings.view', 'documents.view', 'documents.manage', 'ai.use'],
  },
  HR_STAFF: {
    name: 'HR Staff',
    permissions: ['dashboard.view', 'hr.view', 'documents.view'],
  },
}

export const DEFAULT_APPROVAL_ROLE_CODES = ['OWNER', 'GENERAL_MANAGER', 'BRANCH_MANAGER', 'PURCHASING_MANAGER', 'FINANCE_MANAGER', 'WAREHOUSE_MANAGER']
