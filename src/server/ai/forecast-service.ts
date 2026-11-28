/**
 * AI Inventory Forecast — statistik deterministik (bukan LLM):
 * permintaan harian (moving average 90 hari dari ledger pengiriman),
 * deviasi standar → safety stock (z=1.65), days of cover, estimasi stockout.
 * LLM (jika dikonfigurasi) hanya menjelaskan hasil angka.
 */
import { prisma } from '@/server/db'
import type { TenantContext } from '@/server/auth/session'

const Z_95 = 1.65

export async function forecastProduct(ctx: TenantContext, productId: string) {
  const product = await prisma.product.findFirst({
    where: { id: productId, tenantId: ctx.tenantId },
    select: { id: true, code: true, name: true, minStock: true, reorderPoint: true },
  })
  if (!product) throw new Error('product not found')

  const since = new Date(Date.now() - 90 * 86400_000)
  const movements = await prisma.stockMovement.findMany({
    where: { tenantId: ctx.tenantId, productId, type: 'SALES_DELIVERY', movedAt: { gte: since } },
    select: { qty: true, movedAt: true },
  })

  // agregasi per hari
  const perDay = new Map<string, number>()
  for (const m of movements) {
    const key = m.movedAt.toISOString().slice(0, 10)
    perDay.set(key, (perDay.get(key) ?? 0) + Math.abs(Number(m.qty)))
  }
  const dayValues = [...perDay.values()]
  const observedDays = dayValues.length
  const totalQty = dayValues.reduce((a, v) => a + v, 0)
  // rata-rata dihitung terhadap 90 hari (hari tanpa penjualan = 0) — demand rate harian jujur
  const avgDaily = totalQty / 90
  // deviasi standar harian (population, 90 hari window)
  const variance = dayValues.length > 0
    ? dayValues.reduce((a, v) => a + (v - avgDaily) ** 2, 0) / 90
    : 0
  const stdDaily = Math.sqrt(variance)

  const balances = await prisma.stockBalance.findMany({
    where: { tenantId: ctx.tenantId, productId },
    include: { warehouse: { select: { name: true } } },
  })
  const totalOnHand = balances.reduce((a, b) => a + Number(b.qtyOnHand), 0)
  const totalReserved = balances.reduce((a, b) => a + Number(b.qtyReserved), 0)
  const available = totalOnHand - totalReserved

  const daysOfCover = avgDaily > 0 ? available / avgDaily : null
  const stockoutDate = daysOfCover !== null ? new Date(Date.now() + daysOfCover * 86400_000).toISOString() : null
  const safetyStock = Math.ceil(Z_95 * stdDaily * Math.sqrt(14)) // siklus resort 14 hari
  const reorderPointStat = Math.ceil(avgDaily * 14 + safetyStock)

  let trend: 'naik' | 'turun' | 'stabil' = 'stabil'
  if (dayValues.length >= 8) {
    const half = Math.floor(dayValues.length / 2)
    const first = dayValues.slice(0, half).reduce((a, v) => a + v, 0) / half
    const last = dayValues.slice(half).reduce((a, v) => a + v, 0) / (dayValues.length - half)
    if (last > first * 1.15) trend = 'naik'
    else if (last < first * 0.85) trend = 'turun'
  }

  const incoming = await prisma.stockBalance.count({ where: { tenantId: ctx.tenantId, productId } }) // placeholder kept simple
  void incoming

  const isSlowMover = movements.length === 0
  const recommendation = isSlowMover
    ? 'Tidak ada penjualan 90 hari terakhir — evaluasi sebagai slow-moving/dead stock (promo atau stop restock).'
    : daysOfCover !== null && daysOfCover < 14
      ? `Segera reorder ±${Math.max(reorderPointStat - available, reorderPointStat * 0.5).toFixed(0)} unit untuk menutup ~14 hari ke depan.`
      : reorderPointStat > (Number(product.reorderPoint) || 0)
        ? `Pertimbangkan menaikkan reorder point dari ${product.reorderPoint} ke ${reorderPointStat}.`
        : 'Stok cukup untuk horizon 2 minggu; pantau tren permintaan.'

  return {
    produk: product.name,
    kode: product.code,
    periodeAnalisis: '90 hari terakhir (ledger pengiriman aktual)',
    permintaanHarianRata2: Number(avgDaily.toFixed(2)),
    deviasiStandarHarian: Number(stdDaily.toFixed(2)),
    tren: trend,
    hariAdaPenjualan: observedDays,
    stokOnHand: totalOnHand,
    stokReserved: totalReserved,
    stokTersedia: available,
    estimasiHariHabis: daysOfCover !== null ? Number(daysOfCover.toFixed(1)) : null,
    estimasiTanggalHabis: stockoutDate,
    safetyStockSaran: safetyStock,
    reorderPointSaran: reorderPointStat,
    slowMoving: isSlowMover,
    rekomendasi: recommendation,
  }
}
