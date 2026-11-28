'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatRupiah, formatNumber, formatDateTime } from '@/lib/utils'
import { Button, Card, PageHeader, ErrorState, EmptyState, Toolbar, Table, THead, TH, TBody, TR, TD, Badge, TableSkeleton, Pagination, Input, Select } from '@/components/ui'
import { exportCsv } from '@/lib/export-csv'
import { Download } from 'lucide-react'

interface MovementRow {
  id: string
  warehouseId: string
  productId: string
  qty: string
  unitCost: string
  type: string
  refNo: string | null
  note: string | null
  movedAt: string
  product: { code: string; name: string }
  warehouse: { code: string; name: string }
}

interface MasterWarehouses {
  warehouses: { id: string; code: string; name: string; branch: { name: string } | null }[]
}

const MOVEMENT_TYPES = [
  'OPENING', 'PURCHASE_RECEIPT', 'SALES_DELIVERY', 'SALES_RETURN',
  'PURCHASE_RETURN', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'TRANSFER_IN', 'TRANSFER_OUT',
] as const

const TYPE_LABELS: Record<string, string> = {
  OPENING: 'Saldo Awal',
  PURCHASE_RECEIPT: 'Penerimaan Pembelian',
  SALES_DELIVERY: 'Pengiriman Penjualan',
  SALES_RETURN: 'Retur Penjualan',
  PURCHASE_RETURN: 'Retur Pembelian',
  ADJUSTMENT_IN: 'Penyesuaian Masuk',
  ADJUSTMENT_OUT: 'Penyesuaian Keluar',
  TRANSFER_IN: 'Transfer Masuk',
  TRANSFER_OUT: 'Transfer Keluar',
}

/** Signed qty display: + in green for inflow, − in red for outflow. */
function signedQty(value: string): { text: string; className: string } {
  const s = String(value)
  const n = Number(s)
  if (n > 0) return { text: `+${formatNumber(s)}`, className: 'text-emerald-600 dark:text-emerald-400' }
  if (n < 0) return { text: `−${formatNumber(s.slice(1))}`, className: 'text-rose-600 dark:text-rose-400' }
  return { text: formatNumber(s), className: '' }
}

export default function StockMovementsPage() {
  const [page, setPage] = useState(1)
  const [warehouseId, setWarehouseId] = useState('')
  const [type, setType] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['movements', page, warehouseId, type, from, to],
    queryFn: () => api<{ items: MovementRow[]; pagination: ApiPagination }>(`/inventory/movements${qs({
      page, pageSize: 25,
      warehouseId: warehouseId || undefined, type: type || undefined,
      from: from || undefined, to: to || undefined,
    })}`),
  })

  const { data: master } = useQuery({ queryKey: ['master'], queryFn: () => api<MasterWarehouses>('/master') })

  const handleExport = () => {
    if (!data) return
    exportCsv(
      'pergerakan-stok',
      ['Tanggal', 'Produk', 'Tipe', 'Qty', 'UnitCost', 'Ref', 'Gudang'],
      data.items.map((m) => [
        formatDateTime(m.movedAt),
        `${m.product.code} — ${m.product.name}`,
        TYPE_LABELS[m.type] ?? m.type,
        Number(m.qty),
        Number(m.unitCost),
        m.refNo ?? '',
        `${m.warehouse.code} — ${m.warehouse.name}`,
      ]),
    )
  }

  const tableHead = (
    <THead>
      <TR>
        <TH>Waktu</TH><TH>Produk</TH><TH>Tipe</TH><TH>Referensi</TH>
        <TH className="text-right">Qty</TH><TH className="text-right">Harga Satuan</TH><TH>Catatan</TH>
      </TR>
    </THead>
  )

  return (
    <div>
      <PageHeader
        title="Stock Movements"
        description="Ledger immutabel — koreksi hanya melalui adjustment/transfer baru"
      />
      <Card>
        <Toolbar>
          <Select value={warehouseId} onChange={(e) => { setWarehouseId(e.target.value); setPage(1) }} className="w-56">
            <option value="">Semua gudang</option>
            {master?.warehouses.map((w) => (
              <option key={w.id} value={w.id}>{w.code} — {w.name}{w.branch ? ` (${w.branch.name})` : ''}</option>
            ))}
          </Select>
          <Select value={type} onChange={(e) => { setType(e.target.value); setPage(1) }} className="w-48">
            <option value="">Semua tipe</option>
            {MOVEMENT_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
          </Select>
          <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1) }} className="w-40" aria-label="Tanggal mulai" />
          <span className="text-sm text-slate-400">s/d</span>
          <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1) }} className="w-40" aria-label="Tanggal akhir" />
          <div className="ml-auto">
            <Button variant="outline" onClick={handleExport} disabled={!data || isLoading}>
              <Download className="h-4 w-4" /> Ekspor CSV
            </Button>
          </div>
        </Toolbar>

        {isLoading && (
          <Table minW={1050}>
            {tableHead}
            <TableSkeleton rows={8} cols={7} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? (
            <EmptyState
              title="Belum ada pergerakan stok"
              description="Tidak ada pergerakan yang cocok dengan filter yang dipilih."
            />
          )
          : (
            <>
              <Table minW={1050}>
                {tableHead}
                <TBody>
                  {data.items.map((m) => {
                    const qty = signedQty(m.qty)
                    return (
                      <TR key={m.id}>
                        <TD className="whitespace-nowrap">{formatDateTime(m.movedAt)}</TD>
                        <TD className="max-w-[280px] font-medium text-slate-900 dark:text-slate-100">{m.product.code} — {m.product.name}</TD>
                        <TD className="whitespace-nowrap"><Badge status={m.type}>{TYPE_LABELS[m.type] ?? m.type}</Badge></TD>
                        <TD>{m.refNo ?? '—'}</TD>
                        <TD className={`whitespace-nowrap text-right font-medium tabular-nums ${qty.className}`}>{qty.text}</TD>
                        <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(m.unitCost)}</TD>
                        <TD className="max-w-64 truncate" title={m.note ?? undefined}>{m.note ?? '—'}</TD>
                      </TR>
                    )
                  })}
                </TBody>
              </Table>
              <Pagination
                page={page}
                pageSize={data.pagination.pageSize}
                total={data.pagination.total}
                onPageChange={setPage}
              />
            </>
          ))}
      </Card>
    </div>
  )
}
