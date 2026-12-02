'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { cn, formatRupiah, formatDate } from '@/lib/utils'
import { exportCsv } from '@/lib/export-csv'
import { exportExcel } from '@/lib/export-excel'
import { useToast } from '@/components/toast'
import { Button, Card, PageHeader, ErrorState, EmptyState, Table, THead, TH, TBody, TR, TD, Badge, Input, Select, Toolbar, Pagination, TableSkeleton, statusLabel } from '@/components/ui'
import { Search, Download, FileSpreadsheet } from 'lucide-react'

interface SalesInvoiceRow {
  id: string; code: string; invoiceDate: string; dueDate: string; status: string
  total: string; paidAmount: string
  customer: { code: string; name: string }
  salesOrder: { code: string } | null
}

/** Opsi filter status (subset relevan untuk Sales Invoice). */
const STATUS_FILTERS: Record<string, string> = {
  POSTED: 'Terbit',
  PARTIALLY_PAID: 'Sebagian Dibayar',
  PAID: 'Lunas',
}

export default function SalesInvoicesPage() {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const toast = useToast()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['sales-invoices', page, search, status],
    queryFn: () => api<{ items: SalesInvoiceRow[]; pagination: ApiPagination }>(`/sales/invoices${qs({ page, pageSize: 25, search: search || undefined, status: status || undefined })}`),
  })

  const todayStart = new Date()
  todayStart.setHours(0, 0, 0, 0)

  const [exportingExcel, setExportingExcel] = useState(false)

  const buildInvoiceExportRows = () => ({
    headers: ['Kode', 'Tanggal', 'Jatuh Tempo', 'Pelanggan', 'SO', 'Total', 'Dibayar', 'Outstanding', 'Status'],
    rows: (data?.items ?? []).map((inv) => [
      inv.code,
      formatDate(inv.invoiceDate),
      formatDate(inv.dueDate),
      `${inv.customer.name} (${inv.customer.code})`,
      inv.salesOrder?.code ?? '',
      Number(inv.total),
      Number(inv.paidAmount),
      Math.max(0, Number(inv.total) - Number(inv.paidAmount)),
      statusLabel(inv.status),
    ]),
  })

  const exportCurrentPage = () => {
    if (!data || data.items.length === 0) {
      toast.info('Tidak ada data', 'Tidak ada faktur pada tampilan ini untuk diekspor.')
      return
    }
    const { headers, rows } = buildInvoiceExportRows()
    exportCsv('sales-invoices', headers, rows)
    toast.success('Ekspor CSV berhasil', `${data.items.length} faktur pada halaman ini diekspor.`)
  }

  const exportCurrentExcel = async () => {
    if (!data || data.items.length === 0) {
      toast.info('Tidak ada data', 'Tidak ada faktur pada tampilan ini untuk diekspor.')
      return
    }
    setExportingExcel(true)
    try {
      const { headers, rows } = buildInvoiceExportRows()
      await exportExcel('sales-invoices', 'Faktur Penjualan', headers, rows)
      toast.success('Ekspor Excel berhasil', `${data.items.length} faktur pada halaman ini diekspor.`)
    } catch (e) {
      toast.error('Ekspor Excel gagal', e instanceof Error ? e.message : 'Terjadi kesalahan')
    } finally {
      setExportingExcel(false)
    }
  }

  const tableHead = (
    <THead>
      <TR>
        <TH>Kode</TH><TH>Tanggal</TH><TH>Jatuh Tempo</TH><TH>Pelanggan</TH><TH>SO</TH>
        <TH className="text-right">Total</TH><TH className="text-right">Dibayar</TH>
        <TH className="text-right">Outstanding</TH><TH>Status</TH>
      </TR>
    </THead>
  )

  return (
    <div>
      <PageHeader
        title="Sales Invoices"
        description="Faktur penjualan dan status pembayaran pelanggan"
        action={(
          <div className="no-print flex flex-wrap gap-2">
            <Button variant="outline" onClick={exportCurrentPage}>
              <Download className="h-4 w-4" /> Ekspor CSV
            </Button>
            <Button variant="outline" onClick={() => void exportCurrentExcel()} loading={exportingExcel}>
              <FileSpreadsheet className="h-4 w-4" /> Ekspor Excel
            </Button>
          </div>
        )}
      />
      <Card>
        <Toolbar>
          <div className="relative min-w-52 flex-1">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input placeholder="Cari kode faktur atau pelanggan..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} className="pl-8" />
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
          ? <EmptyState title="Belum ada faktur" description="Faktur dibuat otomatis dari sales order yang sudah dikirim." />
          : (
            <>
              <Table minW={1150}>
                {tableHead}
                <TBody>
                  {data.items.map((inv) => {
                    const outstanding = Number(inv.total) - Number(inv.paidAmount)
                    const overdue = outstanding > 0 && new Date(inv.dueDate) < todayStart
                    return (
                      <TR key={inv.id}>
                        <TD className="font-medium text-slate-900 dark:text-slate-100">{inv.code}</TD>
                        <TD className="whitespace-nowrap">{formatDate(inv.invoiceDate)}</TD>
                        <TD className="whitespace-nowrap">{formatDate(inv.dueDate)}</TD>
                        <TD className="max-w-[280px]">
                          <span className="font-medium text-slate-800 dark:text-slate-200">{inv.customer.name}</span>
                          <span className="ml-1.5 text-xs text-slate-400">{inv.customer.code}</span>
                        </TD>
                        <TD>{inv.salesOrder?.code ?? '—'}</TD>
                        <TD className="whitespace-nowrap text-right tabular-nums font-medium">{formatRupiah(inv.total)}</TD>
                        <TD className="whitespace-nowrap text-right tabular-nums text-indigo-600 dark:text-indigo-400">{formatRupiah(inv.paidAmount)}</TD>
                        <TD className={cn('whitespace-nowrap text-right tabular-nums', outstanding > 0 && 'font-medium', overdue && 'text-amber-600 dark:text-amber-400')}>
                          <div className="flex items-center justify-end gap-2">
                            <span className="tabular-nums">{outstanding > 0 ? formatRupiah(outstanding) : '—'}</span>
                            {/* Badge "Jatuh Tempo" memakai gaya rose dari STATUS_STYLES.REJECTED */}
                            {overdue && <Badge status="REJECTED">Jatuh Tempo</Badge>}
                          </div>
                        </TD>
                        <TD className="whitespace-nowrap"><Badge status={inv.status}>{statusLabel(inv.status)}</Badge></TD>
                      </TR>
                    )
                  })}
                </TBody>
              </Table>
              <Pagination page={page} pageSize={data.pagination.pageSize} total={data.pagination.total} onPageChange={setPage} />
            </>
          ))}
      </Card>
    </div>
  )
}
