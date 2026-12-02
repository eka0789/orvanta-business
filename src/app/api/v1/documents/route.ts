import { z } from 'zod'
import { withTenant, ok, parseBody, parseQuery, audit, fail } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { requireEntitlement } from '@/server/auth/entitlement'
import { ingestDocument, ContentError } from '@/server/services/document-service'
import { getStorageProvider } from '@/server/services/storage'

/** Daftar dokumen knowledge base (paginated, newest first). */
export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'documents.view')
  await requireEntitlement(ctx.tenantId, 'documents')
  const querySchema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  const q = parseQuery(req, querySchema)

  const where = { tenantId: ctx.tenantId }
  const [items, total] = await Promise.all([
    prisma.knowledgeDocument.findMany({
      where,
      include: { _count: { select: { chunks: true } } },
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
    prisma.knowledgeDocument.count({ where }),
  ])
  return ok({ items, pagination: { page: q.page, pageSize: q.pageSize, total } })
})

const createSchema = z.object({
  title: z.string().min(2).max(200),
  content: z.string().min(30).max(200_000),
  sourceType: z.enum(['PASTE', 'UPLOAD']),
  fileName: z.string().max(255).optional(),
  mimeType: z.string().max(100).optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
})

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024

function isTextExtractable(fileName: string, mimeType: string): boolean {
  if (mimeType.startsWith('text/') || mimeType === 'application/json') return true
  return /\.(txt|md|csv|json|log)$/i.test(fileName)
}

/** Tambah dokumen + indeks chunk (RAG lokal) dalam satu transaksi; dukung JSON paste atau multipart upload. */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'documents.manage')
  await requireEntitlement(ctx.tenantId, 'documents')
  const ct = req.headers.get('content-type') ?? ''

  if (ct.includes('multipart/form-data')) {
    const form = await req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) {
      return fail('VALIDATION_ERROR', 'File wajib diunggah pada mode multipart', 422)
    }
    if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
      return fail('VALIDATION_ERROR', 'Ukuran file harus antara 1 byte dan 5 MB', 422)
    }

    const rawTitle = String(form.get('title') ?? '').trim() || file.name
    const rawContent = String(form.get('content') ?? '').trim()
    const safeFileName = file.name.replace(/[^\w.\-() ]+/g, '_')
    const mimeType = file.type || 'application/octet-stream'
    const buf = Buffer.from(await file.arrayBuffer())

    let extracted = rawContent
    if (!extracted && isTextExtractable(safeFileName, mimeType)) {
      extracted = buf.toString('utf8').slice(0, 200_000)
    }
    if (extracted.trim().length < 30) {
      extracted = [
        `Dokumen terunggah: ${rawTitle}`,
        `Nama file: ${safeFileName} (${mimeType}, ${file.size} bytes).`,
        extracted,
      ].filter(Boolean).join('\n').trim()
    }

    const storage = getStorageProvider()
    const stored = await storage.put(
      `tenants/${ctx.tenantId}/docs/${Date.now()}-${safeFileName}`,
      buf,
      mimeType,
    )

    try {
      const doc = await prisma.$transaction((tx) =>
        ingestDocument(tx, ctx, {
          title: rawTitle.slice(0, 200),
          content: extracted.slice(0, 200_000),
          sourceType: 'UPLOAD',
          fileName: safeFileName,
          mimeType,
          sizeBytes: file.size,
          storageKey: stored.key,
        }),
      )
      await audit(ctx, 'UPLOAD', 'KnowledgeDocument', doc.id, {
        title: doc.title, fileName: safeFileName, storageProvider: storage.name,
      })
      return ok({ id: doc.id, title: doc.title, chunkCount: doc.chunkCount, storageKey: stored.key }, 201)
    } catch (e) {
      if (e instanceof ContentError) return fail('CONTENT_ERROR', e.message, 422)
      throw e
    }
  }

  const body = await parseBody(req, createSchema)
  try {
    const doc = await prisma.$transaction((tx) => ingestDocument(tx, ctx, body))
    await audit(ctx, 'CREATE', 'KnowledgeDocument', doc.id, { title: doc.title, sourceType: body.sourceType, chunks: doc.chunkCount })
    return ok({ id: doc.id, title: doc.title, chunkCount: doc.chunkCount }, 201)
  } catch (e) {
    if (e instanceof ContentError) return fail('CONTENT_ERROR', e.message, 422)
    throw e
  }
})

/** Hapus dokumen beserta chunk-nya (cascade). */
export const DELETE = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'documents.manage')
  await requireEntitlement(ctx.tenantId, 'documents')
  const idSchema = z.object({ id: z.string().min(1) })
  const q = parseQuery(req, idSchema)
  const existing = await prisma.knowledgeDocument.findFirst({
    where: { id: q.id, tenantId: ctx.tenantId },
    select: { id: true, title: true },
  })
  if (!existing) return fail('NOT_FOUND', 'Document not found', 404)
  await prisma.knowledgeDocument.delete({ where: { id: existing.id } }) // chunks ikut terhapus (cascade)
  await audit(ctx, 'DELETE', 'KnowledgeDocument', existing.id, { title: existing.title })
  return ok({ deleted: true })
})
