'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatRupiah, formatDate } from '@/lib/utils'
import { Button, Card, PageHeader, ErrorState, EmptyState, Input, Select, Table, THead, TH, TBody, TR, TD, Badge, Toolbar, Pagination, TableSkeleton, statusLabel } from '@/components/ui'
import { exportCsv } from '@/lib/export-csv'
import { Download, Plus, Search } from 'lucide-react'

interface PORow {
  id: string; code: string; orderDate: string; status: string; total: string
  supplier: { code: string; name: string }
  warehouse: { code: string; name: string }
  goodsReceipts: { id: string; code: string; status: string }[]
}

const STATUS_OPTIONS = ['DRAFT', 'CONFIRMED', 'PARTIALLY_RECEIVED', 'COMPLETED', 'CANCELLED'] as const

export default function PurchaseOrdersPage() {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['purchase-orders', page, search, status],
    queryFn: () => api<{ items: PORow[]; pagination: ApiPagination }>(`/purchases/orders${qs({ page, pageSize: 25, search: search || undefined, status: status || undefined })}`),
  })

  const exportList = () => {
    if (!data) return
    exportCsv(
      'purchase-order',
      ['Kode', 'Tanggal', 'Supplier', 'Gudang', 'Status', 'GR', 'Total'],
      data.items.map((po) => [
        po.code,
        formatDate(po.orderDate),
        `${po.supplier.code} - ${po.supplier.name}`,
        `${po.warehouse.code} - ${po.warehouse.name}`,
        statusLabel(po.status),
        po.goodsReceipts.length > 0 ? po.goodsReceipts.map((gr) => gr.code).join(', ') : '',
        Number(po.total) || 0,
      ]),
    )
  }

  return (
    <div>
      <PageHeader
        title="Purchase Order"
        description="Order pembelian ke supplier beserta status penerimaan barang"
        action={(
          <Link href="/purchases/orders/new">
            <Button><Plus className="h-4 w-4" /> PO Baru</Button>
          </Link>
        )}
      />
      <Card>
        <Toolbar>
          <div className="relative min-w-52 flex-1">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input placeholder="Cari kode PO atau nama supplier..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} className="pl-8" />
          </div>
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }} className="w-44">
            <option value="">Semua status</option>
            {STATUS_OPTIONS.map((v) => <option key={v} value={v}>{statusLabel(v)}</option>)}
          </Select>
          <Button variant="outline" onClick={exportList} disabled={!data || data.items.length === 0}>
            <Download className="h-4 w-4" /> Ekspor CSV
          </Button>
        </Toolbar>

        {isLoading && (
          <Table minW={1050}>
            <THead>
              <TR><TH>Kode</TH><TH>Supplier</TH><TH>Gudang</TH><TH>Tgl Order</TH><TH>Status</TH><TH>Goods Receipt</TH><TH className="text-right">Total</TH></TR>
            </THead>
            <TableSkeleton rows={6} cols={7} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? <EmptyState title="Belum ada purchase order" description="Buat PO pertama untuk memulai pembelian ke supplier." action={<Link href="/purchases/orders/new"><Button size="sm">Buat PO</Button></Link>} />
          : (
            <>
              <Table minW={1050}>
                <THead>
                  <TR>
                    <TH>Kode</TH><TH>Supplier</TH><TH>Gudang</TH><TH>Tgl Order</TH>
                    <TH>Status</TH><TH>Goods Receipt</TH>
                    <TH className="text-right">Total</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.items.map((po) => (
                    <TR key={po.id}>
                      <TD className="font-medium text-slate-900 dark:text-slate-100">
                        <Link href={`/purchases/orders/${po.id}`} className="text-indigo-600 hover:underline dark:text-indigo-400">{po.code}</Link>
                      </TD>
                      <TD className="max-w-[280px]">{po.supplier.name}<span className="ml-1.5 text-xs text-slate-400">{po.supplier.code}</span></TD>
                      <TD>{po.warehouse.code} — {po.warehouse.name}</TD>
                      <TD className="whitespace-nowrap">{formatDate(po.orderDate)}</TD>
                      <TD className="whitespace-nowrap"><Badge status={po.status}>{statusLabel(po.status)}</Badge></TD>
                      <TD>
                        {po.goodsReceipts.length > 0
                          ? <span className="text-slate-700 dark:text-slate-300">{po.goodsReceipts.length} GR</span>
                          : <span className="text-slate-400">—</span>}
                      </TD>
                      <TD className="whitespace-nowrap text-right tabular-nums font-medium">{formatRupiah(po.total)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <Pagination page={data.pagination.page} pageSize={data.pagination.pageSize} total={data.pagination.total} onPageChange={setPage} />
            </>
          ))}
      </Card>
    </div>
  )
}
