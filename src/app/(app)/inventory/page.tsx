'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatRupiah, formatNumber } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { Button, Card, PageHeader, ErrorState, EmptyState, Toolbar, Table, THead, TH, TBody, TR, TD, Badge, TableSkeleton, Pagination, Input, Select } from '@/components/ui'
import { exportCsv } from '@/lib/export-csv'
import { ClipboardList, Search, Download } from 'lucide-react'

interface BalanceRow {
  id: string
  warehouseId: string
  qtyOnHand: string
  qtyReserved: string
  avgCost: string
  available: string
  valuation: string
  product: { code: string; name: string; minStock: string; reorderPoint: string }
  warehouse: { code: string; name: string }
}

interface MasterWarehouses {
  warehouses: { id: string; code: string; name: string; branch: { name: string } | null }[]
}

export default function InventoryBalancesPage() {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [warehouseId, setWarehouseId] = useState('')
  const can = useCan()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['balances', page, search, warehouseId],
    queryFn: () => api<{ items: BalanceRow[]; pagination: ApiPagination }>(`/inventory/balances${qs({ page, pageSize: 25, search: search || undefined, warehouseId: warehouseId || undefined })}`),
  })

  const { data: master } = useQuery({ queryKey: ['master'], queryFn: () => api<MasterWarehouses>('/master') })

  const handleExport = () => {
    if (!data) return
    exportCsv(
      'saldo-stok',
      ['Produk', 'Kode', 'Gudang', 'OnHand', 'Reserved', 'Available', 'AvgCost', 'Nilai'],
      data.items.map((b) => [
        b.product.name,
        b.product.code,
        `${b.warehouse.code} — ${b.warehouse.name}`,
        Number(b.qtyOnHand),
        Number(b.qtyReserved),
        Number(b.available),
        Number(b.avgCost),
        Number(b.valuation),
      ]),
    )
  }

  const tableHead = (
    <THead>
      <TR>
        <TH>Produk</TH><TH>Gudang</TH>
        <TH className="text-right">On Hand</TH><TH className="text-right">Reserved</TH>
        <TH className="text-right">Available</TH><TH className="text-right">Avg Cost</TH>
        <TH className="text-right">Nilai</TH><TH>Status</TH>
      </TR>
    </THead>
  )

  return (
    <div>
      <PageHeader
        title="Stock Balances"
        description="Saldo stok per produk dan gudang beserta nilai persediaan"
        action={can('inventory.operation') && (
          <Link href="/inventory/actions">
            <Button variant="outline"><ClipboardList className="h-4 w-4" /> Penyesuaian Stok</Button>
          </Link>
        )}
      />
      <Card>
        <Toolbar>
          <div className="relative flex-1 min-w-52">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input placeholder="Cari kode atau nama produk..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} className="pl-8" />
          </div>
          <Select value={warehouseId} onChange={(e) => { setWarehouseId(e.target.value); setPage(1) }} className="w-56">
            <option value="">Semua gudang</option>
            {master?.warehouses.map((w) => (
              <option key={w.id} value={w.id}>{w.code} — {w.name}{w.branch ? ` (${w.branch.name})` : ''}</option>
            ))}
          </Select>
          <div className="ml-auto">
            <Button variant="outline" onClick={handleExport} disabled={!data || isLoading}>
              <Download className="h-4 w-4" /> Ekspor CSV
            </Button>
          </div>
        </Toolbar>

        {isLoading && (
          <Table minW={1050}>
            {tableHead}
            <TableSkeleton rows={8} cols={8} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? (
            <EmptyState
              title="Belum ada saldo stok"
              description="Saldo muncul setelah ada saldo awal, penerimaan pembelian, atau penyesuaian stok."
              action={can('inventory.operation') && (
                <Link href="/inventory/actions"><Button size="sm">Buat Penyesuaian</Button></Link>
              )}
            />
          )
          : (
            <>
              <Table minW={1050}>
                {tableHead}
                <TBody>
                  {data.items.map((b) => {
                    const belowMin = Number(b.product.minStock) > 0 && Number(b.qtyOnHand) < Number(b.product.minStock)
                    return (
                      <TR key={b.id} className={belowMin ? 'bg-amber-50/70 dark:bg-amber-950/30' : undefined}>
                        <TD className="max-w-[280px] font-medium text-slate-900 dark:text-slate-100">{b.product.code} — {b.product.name}</TD>
                        <TD>{b.warehouse.code} — {b.warehouse.name}</TD>
                        <TD className="whitespace-nowrap text-right tabular-nums">{formatNumber(b.qtyOnHand)}</TD>
                        <TD className="whitespace-nowrap text-right tabular-nums">{formatNumber(b.qtyReserved)}</TD>
                        <TD className="whitespace-nowrap text-right font-medium tabular-nums">{formatNumber(b.available)}</TD>
                        <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(b.avgCost)}</TD>
                        <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(b.valuation)}</TD>
                        <TD className="whitespace-nowrap">{belowMin ? <Badge status="PENDING">Di bawah min</Badge> : '—'}</TD>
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
