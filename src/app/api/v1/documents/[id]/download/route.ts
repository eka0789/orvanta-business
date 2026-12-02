import { NextResponse } from 'next/server'
import { withTenant, fail } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { requireEntitlement } from '@/server/auth/entitlement'
import { prisma } from '@/server/db'
import { getStorageProvider } from '@/server/services/storage'

export const GET = withTenant(async (_req, ctx, params) => {
  requirePermission(ctx, 'documents.view')
  await requireEntitlement(ctx.tenantId, 'documents')

  const doc = await prisma.knowledgeDocument.findFirst({
    where: { id: params.id, tenantId: ctx.tenantId },
  })
  if (!doc || !doc.storageKey) {
    return fail('NOT_FOUND', 'File lampiran tidak ditemukan', 404)
  }

  const storage = getStorageProvider()
  const buffer = await storage.get(doc.storageKey)
  const safeName = (doc.fileName ?? `${doc.title}.bin`).replace(/[^\w.\-() ]+/g, '_')

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': doc.mimeType || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${safeName}"`,
      'Content-Length': String(buffer.byteLength),
    },
  })
})
