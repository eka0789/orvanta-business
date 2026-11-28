'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatRupiah, formatDate } from '@/lib/utils'
import { exportCsv } from '@/lib/export-csv'
import { useToast } from '@/components/toast'
import { Button, Card, PageHeader, ErrorState, EmptyState, Table, THead, TH, TBody, TR, TD, Badge, Input, Select, Toolbar, Pagination, TableSkeleton, statusLabel } from '@/components/ui'
import { Plus, Search, Download } from 'lucide-react'

interface SalesOrderRow {
  id: string; code: string; orderDate: string; status: string; total: string; paymentType: string
  customer: { code: string; name: string }
  warehouse: { code: string; name: string }
  _count: { deliveries: number; invoices: number }
}

/** Opsi filter status (subset relevan untuk Sales Order). */
const STATUS_FILTERS: Record<string, string> = {
  DRAFT: 'Draf',
  CONFIRMED: 'Dikonfirmasi',
  PARTIALLY_DELIVERED: 'Sebagian Dikirim',
  COMPLETED: 'Selesai',
  CANCELLED: 'Dibatalkan',
}

export default function SalesOrdersPage() {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const toast = useToast()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['sales-orders', page, search, status],
    queryFn: () => api<{ items: SalesOrderRow[]; pagination: ApiPagination }>(`/sales/orders${qs({ page, pageSize: 25, search: search || undefined, status: status || undefined })}`),
  })

  const exportCurrentPage = () => {
    if (!data || data.items.length === 0) {
      toast.info('Tidak ada data', 'Tidak ada order pada tampilan ini untuk diekspor.')
      return
    }
    exportCsv(
      'sales-orders',
      ['Kode', 'Tanggal', 'Pelanggan', 'Gudang', 'Tipe Bayar', 'Status', 'Total'],
      data.items.map((so) => [
        so.code,
        formatDate(so.orderDate),
        `${so.customer.name} (${so.customer.code})`,
        so.warehouse.code,
        so.paymentType === 'CASH' ? 'Tunai' : 'Kredit',
        statusLabel(so.status),
        Number(so.total),
      ]),
    )
    toast.success('Ekspor CSV berhasil', `${data.items.length} order pada halaman ini diekspor.`)
  }

  const tableHead = (
    <THead>
      <TR>
        <TH>Kode</TH><TH>Pelanggan</TH><TH>Gudang</TH><TH>Tanggal</TH><TH>Pembayaran</TH>
        <TH className="text-right">DO</TH><TH className="text-right">Invoice</TH>
        <TH className="text-right">Total</TH><TH>Status</TH>
      </TR>
    </THead>
  )

  return (
    <div>
      <PageHeader
        title="Sales Orders"
        description="Order penjualan, pengiriman, dan faktur pelanggan"
        action={(
          <>
            <Button variant="outline" onClick={exportCurrentPage}>
              <Download className="h-4 w-4" /> Ekspor CSV
            </Button>
            <Link href="/sales/orders/new"><Button><Plus className="h-4 w-4" /> Order Baru</Button></Link>
          </>
        )}
      />
      <Card>
        <Toolbar>
          <div className="relative min-w-52 flex-1">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input placeholder="Cari kode order atau pelanggan..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} className="pl-8" />
          </div>
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }} className="w-44">
            <option value="">Semua status</option>
            {Object.entries(STATUS_FILTERS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </Select>
        </Toolbar>

        {isLoading && (
          <Table minW={1150}>
            {tableHead}
            <TableSkeleton rows={8} cols={9} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? <EmptyState title="Belum ada sales order" description="Buat order penjualan pertama untuk mulai menjual." action={<Link href="/sales/orders/new"><Button size="sm">Buat Order</Button></Link>} />
          : (
            <>
              <Table minW={1150}>
                {tableHead}
                <TBody>
                  {data.items.map((so) => (
                    <TR key={so.id}>
                      <TD className="font-medium text-slate-900 dark:text-slate-100">
                        <Link href={`/sales/orders/${so.id}`} className="text-indigo-600 hover:underline dark:text-indigo-400">{so.code}</Link>
                      </TD>
                      <TD className="max-w-[280px]">
                        <span className="font-medium text-slate-800 dark:text-slate-200">{so.customer.name}</span>
                        <span className="ml-1.5 text-xs text-slate-400">{so.customer.code}</span>
                      </TD>
                      <TD>{so.warehouse.code}</TD>
                      <TD className="whitespace-nowrap">{formatDate(so.orderDate)}</TD>
                      <TD>{so.paymentType === 'CASH' ? 'Tunai' : 'Kredit'}</TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">{so._count.deliveries}</TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">{so._count.invoices}</TD>
                      <TD className="whitespace-nowrap text-right tabular-nums font-medium">{formatRupiah(so.total)}</TD>
                      <TD className="whitespace-nowrap"><Badge status={so.status}>{statusLabel(so.status)}</Badge></TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <Pagination page={page} pageSize={data.pagination.pageSize} total={data.pagination.total} onPageChange={setPage} />
            </>
          ))}
      </Card>
    </div>
  )
}
