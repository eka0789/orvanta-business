import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withTenant, parseBody, fail } from '@/server/api'
import { requireAnyPermission } from '@/server/auth/session'
import ExcelJS from 'exceljs'

const schema = z.object({
  filename: z.string().min(1).max(80).default('export'),
  sheetName: z.string().max(40).optional(),
  headers: z.array(z.string().min(1)).min(1).max(60),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.null()])).max(60)).default([]),
})

function sanitizeSheetName(raw?: string): string {
  const cleaned = (raw ?? 'Data').replace(/[*?:\\/[\]]/g, '').trim().slice(0, 31)
  return cleaned || 'Data'
}

function sanitizeCell(v: string | number | null): string | number | null {
  if (typeof v !== 'string') return v
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
}

/** Export Excel generik (FR-013): klien mengirim kolom+baris tampilan aktif. */
export const POST = withTenant(async (req, ctx) => {
  requireAnyPermission(ctx, ['sales.export', 'purchasing.export', 'finance.export', 'inventory.export', 'hr.view', 'documents.view'])
  const body = await parseBody(req, schema)
  if (body.rows.length > 50_000) return fail('VALIDATION_ERROR', 'Maksimum 50.000 baris per ekspor', 422)

  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet(sanitizeSheetName(body.sheetName))
  const safeHeaders = body.headers.map((h) => sanitizeCell(h) as string)
  ws.columns = safeHeaders.map((h, idx) => ({
    header: h,
    key: `col_${idx}`,
    width: Math.max(12, Math.min(40, h.length + 6)),
  }))
  ws.getRow(1).font = { bold: true }
  for (const r of body.rows) {
    ws.addRow(r.map(sanitizeCell))
  }
  ws.views = [{ state: 'frozen', ySplit: 1 }]

  const baseName = body.filename.replace(/\.xlsx$/i, '').replace(/[^\w.-]+/g, '_') || 'export'
  const buffer = await wb.xlsx.writeBuffer()
  return new NextResponse(buffer as ArrayBuffer, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${baseName}.xlsx"`,
    },
  })
})
