import { z } from 'zod'
import { withTenant, ok, fail, parseBody, audit } from '@/server/api'
import { requireAnyPermission } from '@/server/auth/session'
import { importRecords, parseImportBuffer, type ImportEntity } from '@/server/services/import-service'

const MAX_IMPORT_BYTES = 5 * 1024 * 1024
const ENTITY_SCHEMA = z.enum(['products', 'customers', 'suppliers'])

const ENTITY_PERMS: Record<ImportEntity, ('settings.manage' | 'products.create' | 'sales.order.create' | 'purchasing.order.create')[]> = {
  products: ['products.create', 'settings.manage'],
  customers: ['sales.order.create', 'settings.manage'],
  suppliers: ['purchasing.order.create', 'settings.manage'],
}

const jsonSchema = z.object({
  entity: ENTITY_SCHEMA,
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(500),
})

export const POST = withTenant(async (req, ctx) => {
  const ct = req.headers.get('content-type') ?? ''

  if (ct.includes('multipart/form-data')) {
    const form = await req.formData()
    const entityParsed = ENTITY_SCHEMA.safeParse(form.get('entity'))
    if (!entityParsed.success) {
      return fail('VALIDATION_ERROR', 'Entity harus products, customers, atau suppliers', 422)
    }
    const entity = entityParsed.data
    requireAnyPermission(ctx, ENTITY_PERMS[entity])

    const file = form.get('file')
    if (!(file instanceof File)) {
      return fail('VALIDATION_ERROR', 'File CSV/XLSX wajib dilampirkan', 422)
    }
    if (file.size === 0 || file.size > MAX_IMPORT_BYTES) {
      return fail('VALIDATION_ERROR', 'Ukuran file import harus 1 byte — 5 MB', 422)
    }

    const buf = Buffer.from(await file.arrayBuffer())
    const rows = await parseImportBuffer(buf, file.name)
    const summary = await importRecords(ctx, entity, rows)
    await audit(ctx, 'BULK_IMPORT', entity, undefined, {
      fileName: file.name, created: summary.created, updated: summary.updated, failed: summary.failed,
    })
    return ok(summary)
  }

  const body = await parseBody(req, jsonSchema)
  requireAnyPermission(ctx, ENTITY_PERMS[body.entity])
  const summary = await importRecords(ctx, body.entity, body.rows)
  await audit(ctx, 'BULK_IMPORT', body.entity, undefined, {
    created: summary.created, updated: summary.updated, failed: summary.failed,
  })
  return ok(summary)
})
