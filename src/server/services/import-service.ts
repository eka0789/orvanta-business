import ExcelJS from 'exceljs'
import { z } from 'zod'
import { prisma } from '@/server/db'
import type { TenantContext } from '@/server/auth/session'
import { BusinessError } from '@/server/errors'

export type ImportEntity = 'products' | 'customers' | 'suppliers'

export interface ImportSummary {
  entity: ImportEntity
  totalRows: number
  created: number
  updated: number
  failed: number
  errors: { row: number; message: string }[]
}

const MAX_IMPORT_ROWS = 500

function normalizeHeader(h: unknown): string {
  return String(h ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

/** RFC-4180 CSV parser supporting quoted commas & escaped quotes. */
function parseCsvLines(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i]
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (ch === '"') {
        inQuotes = false
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(cell.trim())
      cell = ''
    } else if (ch === '\n') {
      row.push(cell.trim())
      if (row.some((c) => c !== '')) rows.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim())
    if (row.some((c) => c !== '')) rows.push(row)
  }
  return rows
}

/** Parse buffer (.csv or .xlsx) into normalized key/value records using row 1 as headers. */
export async function parseImportBuffer(buffer: Buffer, fileName: string): Promise<Record<string, string>[]> {
  let matrix: string[][] = []

  if (fileName.toLowerCase().endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(buffer as unknown as ArrayBuffer)
    const ws = wb.worksheets[0]
    if (!ws) return []
    ws.eachRow((row) => {
      const vals = (row.values as unknown[]).slice(1).map((v) => String(v ?? '').trim())
      if (vals.some((c) => c !== '')) matrix.push(vals)
    })
  } else {
    matrix = parseCsvLines(buffer.toString('utf8'))
  }

  if (matrix.length < 2) return []
  const headers = matrix[0].map(normalizeHeader)
  return matrix.slice(1).map((cells) => {
    const rec: Record<string, string> = {}
    headers.forEach((h, idx) => {
      if (h) rec[h] = cells[idx] ?? ''
    })
    return rec
  })
}

function normalizeRecordKeys(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(raw)) {
    const nk = normalizeHeader(k)
    if (nk) out[nk] = v
  }
  return out
}

const productRowSchema = z.object({
  code: z.string().min(1).max(40),
  name: z.string().min(1).max(200),
  type: z.enum(['GOODS', 'SERVICE']).default('GOODS'),
  baseunitcode: z.string().min(1).max(20).default('PCS'),
  categorycode: z.string().max(30).optional(),
  defaultprice: z.coerce.number().nonnegative().default(0),
  minstock: z.coerce.number().nonnegative().default(0),
  reorderpoint: z.coerce.number().nonnegative().default(0),
  barcode: z.string().max(60).optional(),
  description: z.string().max(500).optional(),
})

const customerRowSchema = z.object({
  code: z.string().min(1).max(40),
  name: z.string().min(1).max(200),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().max(40).optional(),
  city: z.string().max(100).optional(),
  address: z.string().max(300).optional(),
  taxid: z.string().max(60).optional(),
  creditlimit: z.coerce.number().nonnegative().default(0),
  paymenttermdays: z.coerce.number().int().min(0).max(365).default(0),
})

const supplierRowSchema = z.object({
  code: z.string().min(1).max(40),
  name: z.string().min(1).max(200),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().max(40).optional(),
  address: z.string().max(300).optional(),
  taxid: z.string().max(60).optional(),
  paymenttermdays: z.coerce.number().int().min(0).max(365).default(0),
})

/** Upsert master records in batch (max 500 rows) collecting per-row validation errors. */
export async function importRecords(
  ctx: TenantContext,
  entity: ImportEntity,
  rawRows: Record<string, unknown>[],
): Promise<ImportSummary> {
  if (rawRows.length === 0) {
    throw new BusinessError('VALIDATION_ERROR', 'File atau data import kosong')
  }
  if (rawRows.length > MAX_IMPORT_ROWS) {
    throw new BusinessError('VALIDATION_ERROR', `Maksimal ${MAX_IMPORT_ROWS} baris per batch import`)
  }

  let created = 0
  let updated = 0
  const errors: { row: number; message: string }[] = []

  const unitCache = new Map<string, string>()
  const categoryCache = new Map<string, string>()

  if (entity === 'products') {
    const [units, categories] = await Promise.all([
      prisma.unit.findMany({ where: { tenantId: ctx.tenantId }, select: { id: true, code: true } }),
      prisma.productCategory.findMany({ where: { tenantId: ctx.tenantId }, select: { id: true, code: true } }),
    ])
    for (const u of units) unitCache.set(u.code.toUpperCase(), u.id)
    for (const c of categories) categoryCache.set(c.code.toUpperCase(), c.id)
  }

  for (let i = 0; i < rawRows.length; i += 1) {
    const rowNum = i + 2
    const norm = normalizeRecordKeys(rawRows[i])

    try {
      if (entity === 'products') {
        const parsed = productRowSchema.parse({
          ...norm,
          type: norm.type ? String(norm.type).toUpperCase() : 'GOODS',
          baseunitcode: norm.baseunitcode ? String(norm.baseunitcode).toUpperCase() : 'PCS',
        })
        const unitCode = parsed.baseunitcode.toUpperCase()
        let unitId = unitCache.get(unitCode)
        if (!unitId) {
          const u = await prisma.unit.create({ data: { tenantId: ctx.tenantId, code: unitCode, name: unitCode } })
          unitId = u.id
          unitCache.set(unitCode, u.id)
        }

        let categoryId: string | null = null
        if (parsed.categorycode && parsed.categorycode.trim()) {
          const catCode = parsed.categorycode.trim().toUpperCase()
          categoryId = categoryCache.get(catCode) ?? null
          if (!categoryId) {
            const cat = await prisma.productCategory.create({
              data: { tenantId: ctx.tenantId, code: catCode, name: catCode },
            })
            categoryId = cat.id
            categoryCache.set(catCode, cat.id)
          }
        }

        const code = parsed.code.trim().toUpperCase()
        const existing = await prisma.product.findUnique({
          where: { tenantId_code: { tenantId: ctx.tenantId, code } },
          select: { id: true },
        })
        if (existing) {
          await prisma.product.update({
            where: { id: existing.id },
            data: {
              name: parsed.name.trim(),
              type: parsed.type,
              baseUnitId: unitId,
              categoryId,
              defaultPrice: parsed.defaultprice,
              minStock: parsed.minstock,
              reorderPoint: parsed.reorderpoint,
              barcode: parsed.barcode || null,
              description: parsed.description || null,
            },
          })
          updated += 1
        } else {
          await prisma.product.create({
            data: {
              tenantId: ctx.tenantId,
              code,
              name: parsed.name.trim(),
              type: parsed.type,
              baseUnitId: unitId,
              categoryId,
              defaultPrice: parsed.defaultprice,
              minStock: parsed.minstock,
              reorderPoint: parsed.reorderpoint,
              barcode: parsed.barcode || null,
              description: parsed.description || null,
            },
          })
          created += 1
        }
      } else if (entity === 'customers') {
        const parsed = customerRowSchema.parse(norm)
        const code = parsed.code.trim().toUpperCase()
        const existing = await prisma.customer.findUnique({
          where: { tenantId_code: { tenantId: ctx.tenantId, code } },
          select: { id: true },
        })
        const data = {
          name: parsed.name.trim(),
          email: parsed.email || null,
          phone: parsed.phone || null,
          city: parsed.city || null,
          address: parsed.address || null,
          taxId: parsed.taxid || null,
          creditLimit: parsed.creditlimit,
          paymentTermDays: parsed.paymenttermdays,
        }
        if (existing) {
          await prisma.customer.update({ where: { id: existing.id }, data })
          updated += 1
        } else {
          await prisma.customer.create({ data: { tenantId: ctx.tenantId, code, ...data } })
          created += 1
        }
      } else {
        const parsed = supplierRowSchema.parse(norm)
        const code = parsed.code.trim().toUpperCase()
        const existing = await prisma.supplier.findUnique({
          where: { tenantId_code: { tenantId: ctx.tenantId, code } },
          select: { id: true },
        })
        const data = {
          name: parsed.name.trim(),
          email: parsed.email || null,
          phone: parsed.phone || null,
          address: parsed.address || null,
          taxId: parsed.taxid || null,
          paymentTermDays: parsed.paymenttermdays,
        }
        if (existing) {
          await prisma.supplier.update({ where: { id: existing.id }, data })
          updated += 1
        } else {
          await prisma.supplier.create({ data: { tenantId: ctx.tenantId, code, ...data } })
          created += 1
        }
      }
    } catch (e) {
      const msg = e instanceof z.ZodError
        ? e.issues.map((iss) => `${iss.path.join('.')}: ${iss.message}`).join('; ')
        : e instanceof Error ? e.message : 'Baris tidak valid'
      errors.push({ row: rowNum, message: msg })
    }
  }

  return {
    entity,
    totalRows: rawRows.length,
    created,
    updated,
    failed: errors.length,
    errors: errors.slice(0, 50),
  }
}
