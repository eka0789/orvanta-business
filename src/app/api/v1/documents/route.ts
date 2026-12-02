import { z } from 'zod'
import { withTenant, ok, parseBody, parseQuery, audit, fail } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { requireEntitlement } from '@/server/auth/entitlement'
import { ingestDocument, ContentError } from '@/server/services/document-service'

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

/** Tambah dokumen + indeks chunk (RAG lokal) dalam satu transaksi. */
export const POST = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'documents.manage')
  await requireEntitlement(ctx.tenantId, 'documents')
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
