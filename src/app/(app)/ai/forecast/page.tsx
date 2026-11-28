'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ChevronDown, ChevronRight, Download, Minus, PauseCircle, TrendingDown, TrendingUp } from 'lucide-react'
import { api } from '@/lib/api'
import { cn, formatNumber, formatDate } from '@/lib/utils'
import { useCan, useSession } from '@/lib/session'
import { Button, Card, CardHeader, EmptyState, ErrorState, LoadingState, PageHeader, Table, TableSkeleton, TBody, TD, TH, THead, TR } from '@/components/ui'
import { exportCsv } from '@/lib/export-csv'

// ── Bentuk payload GET /ai/forecast ──
type Tren = 'naik' | 'turun' | 'stabil'

interface ForecastItem {
  produk: string
  kode: string
  periodeAnalisis: string
  permintaanHarianRata2: number
  deviasiStandarHarian: number
  tren: Tren
  hariAdaPenjualan: number
  stokOnHand: number
  stokReserved: number
  stokTersedia: number
  estimasiHariHabis: number | null
  estimasiTanggalHabis: string | null
  safetyStockSaran: number
  reorderPointSaran: number
  slowMoving: boolean
  rekomendasi: string
  /** ID internal produk (dari route) untuk link ke detail produk. */
  internalId?: string
}

interface ForecastPayload {
  risky: ForecastItem[]
  slowMoving: ForecastItem[]
  analyzedCount: number
}

/** Header tab dua fitur AI — navigasi antar route /ai dan /ai/forecast. */
function AiTabs({ active }: { active: 'chat' | 'forecast' }) {
  const tabs = [
    { key: 'chat', href: '/ai', label: 'AI Assistant' },
    { key: 'forecast', href: '/ai/forecast', label: 'Forecast Stok' },
  ] as const
  return (
    <div className="flex w-fit flex-wrap gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          className={cn(
            'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
            active === t.key
              ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
              : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200',
          )}
        >
          {t.label}
        </Link>
      ))}
    </div>
  )
}

function TrendBadge({ tren }: { tren: Tren }) {
  const Icon = tren === 'naik' ? TrendingUp : tren === 'turun' ? TrendingDown : Minus
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
        tren === 'naik' && 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
        tren === 'turun' && 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
        tren === 'stabil' && 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
      )}
    >
      <Icon className="h-3 w-3" /> {tren}
    </span>
  )
}

/** Nada latar baris berdasarkan kedekatan estimasi stockout. */
function rowTone(r: ForecastItem): string {
  if (r.estimasiHariHabis !== null && r.estimasiHariHabis < 7) return 'bg-rose-50 dark:bg-rose-950/30'
  if (r.estimasiHariHabis !== null && r.estimasiHariHabis < 14) return 'bg-amber-50 dark:bg-amber-950/30'
  return ''
}

function DetailField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200/70 p-2.5 dark:border-slate-800">
      <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">{label}</p>
      <p className="mt-0.5 text-sm font-medium text-slate-800 dark:text-slate-200">{value}</p>
    </div>
  )
}

/** Baris produk berisiko + baris detail yang bisa dibuka (chevron). */
function RiskyRow({ item, open, onToggle }: { item: ForecastItem; open: boolean; onToggle: () => void }) {
  const tone = rowTone(item)
  return (
    <>
      <TR className={cn(tone, 'cursor-pointer')} onClick={onToggle}>
        <TD className="w-8">
          {open ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}
        </TD>
        <TD className="max-w-[280px]">
          <span className="font-medium text-slate-900 dark:text-slate-100">{item.produk}</span>
          <span className="block text-xs text-slate-400 dark:text-slate-500">{item.kode}</span>
        </TD>
        <TD className="whitespace-nowrap"><TrendBadge tren={item.tren} /></TD>
        <TD className="whitespace-nowrap text-right tabular-nums">{formatNumber(item.permintaanHarianRata2)}</TD>
        <TD className="whitespace-nowrap text-right tabular-nums">{formatNumber(item.stokTersedia)}</TD>
        <TD className="whitespace-nowrap text-right tabular-nums">
          {item.estimasiHariHabis !== null ? (
            <>
              <span className={cn(
                'font-medium',
                item.estimasiHariHabis < 7 ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400',
              )}>
                {formatNumber(item.estimasiHariHabis)} hari
              </span>
              {item.estimasiTanggalHabis && (
                <span className="block text-[10px] text-slate-400 dark:text-slate-500">{formatDate(item.estimasiTanggalHabis)}</span>
              )}
            </>
          ) : (
            '—'
          )}
        </TD>
        <TD className="whitespace-nowrap text-right tabular-nums">{formatNumber(item.safetyStockSaran)}</TD>
        <TD className="whitespace-nowrap text-right tabular-nums">{formatNumber(item.reorderPointSaran)}</TD>
        <TD className="max-w-56">
          <span className="line-clamp-2 text-xs text-slate-500 dark:text-slate-400">{item.rekomendasi}</span>
        </TD>
      </TR>
      {open && (
        <TR className={cn(tone)}>
          <TD colSpan={9}>
            <div className="space-y-3 py-1">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                <DetailField label="Permintaan/Hari (rata-rata)" value={`${formatNumber(item.permintaanHarianRata2)} unit`} />
                <DetailField label="Deviasi Standar Harian" value={formatNumber(item.deviasiStandarHarian)} />
                <DetailField label="Hari Ada Penjualan" value={`${item.hariAdaPenjualan} / 90 hari`} />
                <DetailField label="Stok On Hand" value={formatNumber(item.stokOnHand)} />
                <DetailField label="Stok Reserved" value={formatNumber(item.stokReserved)} />
                <DetailField label="Estimasi Tanggal Habis" value={item.estimasiTanggalHabis ? formatDate(item.estimasiTanggalHabis) : '—'} />
              </div>
              <div>
                <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400 dark:text-slate-500">Rekomendasi</p>
                <p className="mt-1 text-sm leading-relaxed text-slate-700 dark:text-slate-300">{item.rekomendasi}</p>
                <p className="mt-2 text-[10px] text-slate-400 dark:text-slate-500">{item.periodeAnalisis}</p>
              </div>
              {item.internalId && (
                <Link
                  href={`/products/${item.internalId}`}
                  className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  Lihat detail produk <ChevronRight className="h-3 w-3" />
                </Link>
              )}
            </div>
          </TD>
        </TR>
      )}
    </>
  )
}

export default function AiForecastPage() {
  const can = useCan()
  const { isLoading: sessionLoading } = useSession()
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['ai-forecast'],
    queryFn: () => api<ForecastPayload>('/ai/forecast'),
  })

  const toggleExpand = (kode: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(kode)) next.delete(kode)
      else next.add(kode)
      return next
    })
  }

  const handleExport = () => {
    if (!data) return
    exportCsv(
      'forecast-stok-berisiko',
      ['Kode', 'Produk', 'Tren', 'Permintaan/Hari', 'Tersedia', 'EstHabis(hari)', 'SafetyStock', 'ReorderPoint', 'Rekomendasi'],
      data.risky.map((r) => [
        r.kode,
        r.produk,
        r.tren,
        r.permintaanHarianRata2,
        r.stokTersedia,
        r.estimasiHariHabis ?? '',
        r.safetyStockSaran,
        r.reorderPointSaran,
        r.rekomendasi,
      ]),
    )
  }

  if (sessionLoading) return <LoadingState label="Memuat sesi..." />
  if (!can('ai.use')) return <ErrorState message="Anda tidak memiliki akses AI" />

  return (
    <div>
      <PageHeader
        title="Forecast Stok"
        description={
          data
            ? `Dianalisis dari ${data.analyzedCount} produk — statistik 90 hari dari ledger aktual; bukan LLM`
            : 'Statistik permintaan & rekomendasi stok dari ledger aktual — bukan LLM'
        }
      />

      <div className="mb-4">
        <AiTabs active="forecast" />
      </div>

      {error ? (
        <Card>
          <ErrorState message={error.message} onRetry={refetch} />
        </Card>
      ) : (
        <div className="space-y-5">
          {/* Berisiko habis */}
          <Card>
            <CardHeader
              title={
                <span className="inline-flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-rose-500" /> Berisiko Habis
                </span>
              }
              subtitle="Urut berdasarkan estimasi hari habis terdekat — klik baris untuk detail"
              action={
                <Button variant="outline" size="sm" onClick={handleExport} disabled={!data || data.risky.length === 0}>
                  <Download className="h-3.5 w-3.5" /> Ekspor CSV
                </Button>
              }
            />
            {isLoading ? (
              <Table minW={1150}>
                <THead>
                  <TR>
                    <TH className="w-8" />
                    <TH>Produk</TH><TH>Tren</TH>
                    <TH className="text-right">Permintaan/Hari</TH><TH className="text-right">Tersedia</TH>
                    <TH className="text-right">Estimasi Habis</TH>
                    <TH className="text-right">Safety Stock</TH><TH className="text-right">Reorder Point</TH>
                    <TH>Rekomendasi</TH>
                  </TR>
                </THead>
                <TableSkeleton rows={6} cols={9} />
              </Table>
            ) : !data || data.risky.length === 0 ? (
              <EmptyState
                title="Tidak ada produk berisiko habis"
                description="Semua produk bertipe GOODS aktif punya estimasi stok lebih dari 14 hari ke depan."
              />
            ) : (
              <Table minW={1150}>
                <THead>
                  <TR>
                    <TH className="w-8" />
                    <TH>Produk</TH><TH>Tren</TH>
                    <TH className="text-right">Permintaan/Hari</TH><TH className="text-right">Tersedia</TH>
                    <TH className="text-right">Estimasi Habis</TH>
                    <TH className="text-right">Safety Stock</TH><TH className="text-right">Reorder Point</TH>
                    <TH>Rekomendasi</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.risky.map((r) => (
                    <RiskyRow key={r.kode} item={r} open={expanded.has(r.kode)} onToggle={() => toggleExpand(r.kode)} />
                  ))}
                </TBody>
              </Table>
            )}
          </Card>

          {/* Slow moving */}
          <Card>
            <CardHeader
              title={
                <span className="inline-flex items-center gap-2">
                  <PauseCircle className="h-4 w-4 text-slate-400" /> Slow Moving
                </span>
              }
              subtitle="Tidak ada penjualan dalam 90 hari terakhir — kandidat promo atau stop restock"
            />
            {isLoading ? (
              <Table>
                <THead>
                  <TR><TH>Kode</TH><TH>Produk</TH><TH className="text-right">Tersedia</TH><TH>Rekomendasi</TH></TR>
                </THead>
                <TableSkeleton rows={4} cols={4} />
              </Table>
            ) : !data || data.slowMoving.length === 0 ? (
              <EmptyState
                title="Tidak ada produk slow moving"
                description="Semua produk bertipe GOODS aktif tercatat ada penjualan dalam 90 hari terakhir."
              />
            ) : (
              <Table>
                <THead>
                  <TR><TH>Kode</TH><TH>Produk</TH><TH className="text-right">Tersedia</TH><TH>Rekomendasi</TH></TR>
                </THead>
                <TBody>
                  {data.slowMoving.map((r) => (
                    <TR key={r.kode}>
                      <TD className="font-medium text-slate-900 dark:text-slate-100">{r.kode}</TD>
                      <TD className="max-w-[280px]"><span className="line-clamp-2" title={r.produk}>{r.produk}</span></TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">{formatNumber(r.stokTersedia)}</TD>
                      <TD className="max-w-[280px] text-xs text-slate-500 dark:text-slate-400"><span className="line-clamp-2" title={r.rekomendasi}>{r.rekomendasi}</span></TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
        </div>
      )}
    </div>
  )
}
