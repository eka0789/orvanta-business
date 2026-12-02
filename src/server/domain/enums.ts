/**
 * Central status/enum constants (ADR-002: no Prisma enums for SQLite portability).
 * All persisted status values MUST come from here and are validated by Zod.
 */

export const DOC_TYPE = {
  SO: 'SO', INV: 'INV', DO: 'DO', QTN: 'QTN',
  PO: 'PO', GR: 'GR', PR: 'PR', SI: 'SI', SP: 'SP',
  CP: 'CP', ADJ: 'ADJ', TRF: 'TRF', JE: 'JE', RTN: 'RTN', PTR: 'PTR',
  EXP: 'EXP', OPN: 'OPN',
} as const
export type DocType = (typeof DOC_TYPE)[keyof typeof DOC_TYPE]

export const SO_STATUS = ['DRAFT', 'CONFIRMED', 'PARTIALLY_DELIVERED', 'COMPLETED', 'CANCELLED'] as const
export const DO_STATUS = ['DRAFT', 'POSTED', 'CANCELLED'] as const
export const INVOICE_STATUS = ['DRAFT', 'POSTED', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'] as const
export const PO_STATUS = ['DRAFT', 'CONFIRMED', 'PARTIALLY_RECEIVED', 'COMPLETED', 'CANCELLED'] as const
export const PR_STATUS = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CONVERTED', 'CANCELLED'] as const
export const GR_STATUS = ['DRAFT', 'POSTED', 'CANCELLED'] as const
export const ADJ_STATUS = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'POSTED', 'CANCELLED'] as const
export const TRANSFER_STATUS = ['DRAFT', 'IN_TRANSIT', 'COMPLETED', 'CANCELLED'] as const
export const JE_STATUS = ['DRAFT', 'POSTED', 'REVERSED'] as const
export const PAYMENT_STATUS = ['DRAFT', 'POSTED', 'CANCELLED'] as const

export const MOVEMENT_TYPES = [
  'OPENING', 'PURCHASE_RECEIPT', 'SALES_DELIVERY', 'SALES_RETURN',
  'PURCHASE_RETURN', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'TRANSFER_IN', 'TRANSFER_OUT',
] as const
export type MovementType = (typeof MOVEMENT_TYPES)[number]

export const IN_MOVEMENTS: MovementType[] = ['OPENING', 'PURCHASE_RECEIPT', 'SALES_RETURN', 'ADJUSTMENT_IN', 'TRANSFER_IN']
export const OUT_MOVEMENTS: MovementType[] = ['SALES_DELIVERY', 'PURCHASE_RETURN', 'ADJUSTMENT_OUT', 'TRANSFER_OUT']

export const ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'] as const
export type AccountType = (typeof ACCOUNT_TYPES)[number]

export const ACCOUNT_MAPPING_KEYS = [
  'SALES_REVENUE', 'SALES_DISCOUNT', 'AR', 'INVENTORY', 'COGS',
  'AP', 'TAX_OUT', 'TAX_IN', 'CASH', 'BANK', 'INVENTORY_ADJUSTMENT',
  'ACCUM_DEPRECIATION', 'DEPRECIATION_EXPENSE', 'SALARY_EXPENSE', 'SALARY_PAYABLE',
] as const
export type AccountMappingKey = (typeof ACCOUNT_MAPPING_KEYS)[number]

export const APPROVAL_DOC_TYPES = ['PURCHASE_REQUEST', 'STOCK_ADJUSTMENT', 'EXPENSE'] as const

/** Sum of two decimal strings without float — uses Prisma.Decimal */
import { Prisma } from '@prisma/client'
export const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v)
export const dec = (v: Prisma.Decimal | string | number): string => new Prisma.Decimal(v).toFixed(4)
export const dec2 = (v: Prisma.Decimal | string | number): string => new Prisma.Decimal(v).toFixed(2)
