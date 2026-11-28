import { NextRequest } from 'next/server'
import { withTenant, ok } from '@/server/api'
import { requirePermission } from '@/server/auth/session'
import { prisma } from '@/server/db'
import { forecastProduct } from '@/server/ai/forecast-service'

/** Prediksi kebutuhan stok (statistik). ?productId= satu produk; tanpa → 12 paling berisiko. */
export const GET = withTenant(async (req, ctx) => {
  requirePermission(ctx, 'inventory.view')
  const productId = new URL(req.url).searchParams.get('productId')
  if (productId) {
    return ok(await forecastProduct(ctx, productId))
  }
  const products = await prisma.product.findMany({
    where: { tenantId: ctx.tenantId, type: 'GOODS', status: 'ACTIVE' },
    select: { id: true, code: true, name: true },
    orderBy: { code: 'asc' },
    take: 60,
  })
  const results: Record<string, unknown>[] = []
  for (const p of products) {
    try {
      const f = await forecastProduct(ctx, p.id)
      results.push({ ...f, internalId: p.id })
    } catch { /* skip */ }
  }
  const risky = results
    .filter((r) => (r.estimasiHariHabis as number | null) !== null && !(r.slowMoving as boolean))
    .sort((a, b) => ((a.estimasiHariHabis as number | null) ?? 9999) - ((b.estimasiHariHabis as number | null) ?? 9999))
    .slice(0, 12)
    .map((r) => {
      return r
    })
  const slow = results.filter((r) => r.slowMoving as boolean).slice(0, 12)
  return ok({ risky, slowMoving: slow, analyzedCount: results.length })
})
