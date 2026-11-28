'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatRupiah, formatDate } from '@/lib/utils'
import { Button, Card, PageHeader, ErrorState, EmptyState, Input, Select, Table, THead, TH, TBody, TR, TD, Badge, Toolbar, Pagination, TableSkeleton, statusLabel } from '@/components/ui'
import { exportCsv } from '@/lib/export-csv'
import { Download, Search, Wallet } from 'lucide-react'

interface SIListRow {
  id: string
  code: string
  invoiceDate: string
  dueDate: string
  status: string
  subtotal: string
  taxAmount: string
  total: string
  paidAmount: string
  supplier: { code: string; name: string }
  purchaseOrder: { code: string } | null
}

interface MasterData {
  suppliers: { id: string; code: string; name: string }[]
}

const STATUS_OPTIONS = ['POSTED', 'PARTIALLY_PAID', 'PAID', 'DRAFT', 'CANCELLED'] as const

function outstandingOf(row: SIListRow): number {
  return Math.max(0, (Number(row.total) || 0) - (Number(row.paidAmount) || 0))
}

function isOverdue(row: SIListRow): boolean {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return outstandingOf(row) > 0 && new Date(row.dueDate) < today
}

export default function SupplierInvoicesPage() {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [supplierId, setSupplierId] = useState('')
  const [openOnly, setOpenOnly] = useState(false)

  const { data: master } = useQuery({ queryKey: ['master'], queryFn: () => api<MasterData>('/master') })

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['supplier-invoices', page, search, status, supplierId, openOnly],
    queryFn: () => api<{ items: SIListRow[]; pagination: ApiPagination }>(
      `/purchases/invoices${qs({
        page,
        pageSize: 20,
        search: search || undefined,
        status: status || undefined,
        supplierId: supplierId || undefined,
        open: openOnly ? 'true' : undefined,
      })}`,
    ),
  })

  const exportList = () => {
    if (!data) return
    exportCsv(
      'faktur-supplier',
      ['Kode', 'Tanggal', 'Jatuh Tempo', 'Supplier', 'PO', 'Total', 'Dibayar', 'Outstanding', 'Status'],
      data.items.map((row) => [
        row.code,
        formatDate(row.invoiceDate),
        formatDate(row.dueDate),
        `${row.supplier.code} - ${row.supplier.name}`,
        row.purchaseOrder?.code ?? '',
        Number(row.total) || 0,
        Number(row.paidAmount) || 0,
        outstandingOf(row),
        statusLabel(row.status),
      ]),
    )
  }

  return (
    <div>
      <PageHeader
        title="Faktur Supplier"
        description="Tagihan (utang) dari supplier beserta status pembayaran"
        action={(
          <Link href="/purchases/payments">
            <Button><Wallet className="h-4 w-4" /> Buat Pembayaran</Button>
          </Link>
        )}
      />
      <Card>
        <Toolbar>
          <div className="relative min-w-52 flex-1">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input placeholder="Cari kode faktur atau nama supplier..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} className="pl-8" />
          </div>
          <Select value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setPage(1) }} className="w-52">
            <option value="">Semua supplier</option>
            {master?.suppliers.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
          </Select>
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }} className="w-44">
            <option value="">Semua status</option>
            {STATUS_OPTIONS.map((v) => <option key={v} value={v}>{statusLabel(v)}</option>)}
          </Select>
          <label className="inline-flex cursor-pointer select-none items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
            <input
              type="checkbox"
              checked={openOnly}
              onChange={(e) => { setOpenOnly(e.target.checked); setPage(1) }}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Hanya belum lunas
          </label>
          <Button variant="outline" onClick={exportList} disabled={!data || data.items.length === 0}>
            <Download className="h-4 w-4" /> Ekspor CSV
          </Button>
        </Toolbar>

        {isLoading && (
          <Table minW={1150}>
            <THead>
              <TR><TH>Kode</TH><TH>Tanggal</TH><TH>Jatuh Tempo</TH><TH>Supplier</TH><TH>PO</TH><TH className="text-right">Total</TH><TH className="text-right">Dibayar</TH><TH className="text-right">Outstanding</TH><TH>Status</TH></TR>
            </THead>
            <TableSkeleton rows={6} cols={9} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? <EmptyState title="Belum ada faktur supplier" description="Faktur dibuat dari purchase order yang sudah menerima barang." />
          : (
            <>
              <Table minW={1150}>
                <THead>
                  <TR>
                    <TH>Kode</TH><TH>Tanggal</TH><TH>Jatuh Tempo</TH><TH>Supplier</TH><TH>PO</TH>
                    <TH className="text-right">Total</TH><TH className="text-right">Dibayar</TH><TH className="text-right">Outstanding</TH>
                    <TH>Status</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.items.map((row) => (
                    <TR key={row.id}>
                      <TD className="font-medium text-slate-900 dark:text-slate-100">{row.code}</TD>
                      <TD className="whitespace-nowrap">{formatDate(row.invoiceDate)}</TD>
                      <TD className="whitespace-nowrap">
                        <span className={isOverdue(row) ? 'text-rose-600 dark:text-rose-400' : undefined}>{formatDate(row.dueDate)}</span>
                        {isOverdue(row) && (
                          <span className="ml-2 inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                            Jatuh Tempo
                          </span>
                        )}
                      </TD>
                      <TD className="max-w-[280px]">{row.supplier.name}<span className="ml-1.5 text-xs text-slate-400">{row.supplier.code}</span></TD>
                      <TD>{row.purchaseOrder?.code ?? '—'}</TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(row.total)}</TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(row.paidAmount)}</TD>
                      <TD className="whitespace-nowrap text-right font-medium tabular-nums">{formatRupiah(outstandingOf(row))}</TD>
                      <TD className="whitespace-nowrap"><Badge status={row.status}>{statusLabel(row.status)}</Badge></TD>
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
