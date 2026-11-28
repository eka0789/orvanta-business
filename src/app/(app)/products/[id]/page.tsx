'use client'

import { useQuery } from '@tanstack/react-query'
import { useParams } from 'next/navigation'
import { api } from '@/lib/api'
import { formatRupiah, formatNumber, formatDate, formatDateTime } from '@/lib/utils'
import { Card, CardHeader, PageHeader, LoadingState, ErrorState, Badge, Table, THead, TH, TBody, TR, TD, EmptyState, statusLabel } from '@/components/ui'

interface Detail {
  id: string; code: string; name: string; type: string; status: string
  barcode?: string | null; description?: string | null
  minStock: string; maxStock: string; reorderPoint: string; defaultPrice: string
  category: { code: string; name: string } | null
  baseUnit: { code: string; name: string }
  createdAt: string; updatedAt: string
  balances: {
    id: string; qtyOnHand: string; qtyReserved: string; avgCost: string
    warehouse: { code: string; name: string }
  }[]
}

export default function ProductDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['product', id],
    queryFn: () => api<Detail>(`/products/${id}`),
  })

  if (isLoading) return <LoadingState />
  if (error || !data) return <ErrorState message={error?.message} onRetry={refetch} />

  const totalValue = data.balances.reduce((a, b) => a + Number(b.qtyOnHand) * Number(b.avgCost), 0)

  return (
    <div className="space-y-6">
      <PageHeader
        title={data.name}
        description={`${data.code}${data.category ? ` • ${data.category.name}` : ''} • ${data.type === 'GOODS' ? 'Barang' : 'Jasa'}`}
        action={<Badge status={data.status}>{statusLabel(data.status)}</Badge>}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Informasi" />
          <dl className="space-y-2.5 p-5 text-sm">
            <InfoRow label="Barcode" value={data.barcode ?? '—'} />
            <InfoRow label="Satuan dasar" value={`${data.baseUnit.code} (${data.baseUnit.name})`} />
            <InfoRow label="Harga default" value={formatRupiah(data.defaultPrice)} />
            <InfoRow label="Stok minimum" value={formatNumber(data.minStock)} />
            <InfoRow label="Reorder point" value={formatNumber(data.reorderPoint)} />
            <InfoRow label="Dibuat" value={formatDate(data.createdAt)} />
            <InfoRow label="Diubah" value={formatDateTime(data.updatedAt)} />
          </dl>
          {data.description && (
            <div className="border-t border-slate-100 p-5 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-400">
              <p className="mb-1 text-xs font-medium uppercase text-slate-400">Deskripsi</p>
              {data.description}
            </div>
          )}
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Stok per Gudang" subtitle={`Total nilai persediaan: ${formatRupiah(totalValue)}`} />
          {data.balances.length === 0 ? (
            <EmptyState title="Belum ada stok" description="Produk ini belum memiliki saldo stok di gudang mana pun." />
          ) : (
            <Table>
              <THead><TR><TH>Gudang</TH><TH className="text-right">On Hand</TH><TH className="text-right">Reserved</TH><TH className="text-right">Available</TH><TH className="text-right">Avg Cost</TH><TH className="text-right">Nilai</TH></TR></THead>
              <TBody>
                {data.balances.map((b) => {
                  const available = Number(b.qtyOnHand) - Number(b.qtyReserved)
                  return (
                    <TR key={b.id}>
                      <TD><span className="font-medium">{b.warehouse.code}</span> — {b.warehouse.name}</TD>
                      <TD className="text-right tabular-nums">{formatNumber(b.qtyOnHand)}</TD>
                      <TD className="text-right tabular-nums text-amber-600 dark:text-amber-400">{formatNumber(b.qtyReserved)}</TD>
                      <TD className="text-right tabular-nums font-medium">{formatNumber(available)}</TD>
                      <TD className="text-right tabular-nums">{formatRupiah(b.avgCost)}</TD>
                      <TD className="text-right tabular-nums">{formatRupiah(Number(b.qtyOnHand) * Number(b.avgCost))}</TD>
                    </TR>
                  )
                })}
              </TBody>
            </Table>
          )}
        </Card>
      </div>
    </div>
  )
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="text-right font-medium text-slate-800 dark:text-slate-200">{value}</dd>
    </div>
  )
}
