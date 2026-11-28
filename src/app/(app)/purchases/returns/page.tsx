'use client'

import { Fragment, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatRupiah, formatNumber, formatDate } from '@/lib/utils'
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, Pagination, Select, Table, TableSkeleton, TBody, TD, TH, THead, TR, Toolbar, statusLabel } from '@/components/ui'
import { exportCsv } from '@/lib/export-csv'
import { ChevronRight, Download, Info } from 'lucide-react'

interface ReturnItemRow {
  id: string
  qty: string
  product: { code: string; name: string }
}

interface ReturnListRow {
  id: string
  code: string
  returnDate: string
  reason: string
  status: string
  total: string
  invoice: { code: string; supplier: { code: string; name: string } }
  warehouse: { code: string; name: string }
  items: ReturnItemRow[]
}

const COLS = 8

export default function PurchaseReturnsPage() {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['purchase-returns', page, pageSize],
    queryFn: () => api<{ items: ReturnListRow[]; pagination: ApiPagination }>(
      `/purchases/returns${qs({ page, pageSize })}`,
    ),
  })

  const toggleRow = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const exportList = () => {
    if (!data) return
    exportCsv(
      'retur-pembelian',
      ['Kode', 'Tanggal', 'Invoice', 'Supplier', 'Gudang', 'Jumlah Baris', 'Total', 'Alasan'],
      data.items.map((row) => [
        row.code,
        formatDate(row.returnDate),
        row.invoice.code,
        `${row.invoice.supplier.code} - ${row.invoice.supplier.name}`,
        `${row.warehouse.code} - ${row.warehouse.name}`,
        row.items.length,
        Number(row.total) || 0,
        row.reason,
      ]),
    )
  }

  return (
    <div>
      <PageHeader
        title="Retur Pembelian"
        description="Riwayat retur barang pembelian ke supplier beserta jurnal otomatisnya"
      />

      <Card className="mb-6 border-indigo-200 bg-indigo-50/50 dark:border-indigo-900 dark:bg-indigo-950/30">
        <div className="flex items-start gap-3 p-5">
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-indigo-500" />
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Kebijakan Retur Pembelian</h3>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-sm text-slate-600 dark:text-slate-300">
              <li>Hanya faktur supplier berstatus Terposting / Sebagian Dibayar yang dapat diretur, dan faktur harus masih memiliki outstanding.</li>
              <li>Qty retur per produk tidak boleh melebihi qty faktur dikurangi retur sebelumnya (divalidasi server).</li>
              <li>Total retur tidak boleh melebihi outstanding faktur terkait.</li>
              <li>Jurnal otomatis: Dr Utang Usaha / Cr Persediaan + PPN Masukan (selisih ke penyesuaian); stok keluar dengan nilai WAC.</li>
            </ul>
            <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
              Form retur dibuat dari dokumen faktur supplier melalui API — UI form retur per-baris menunggu endpoint detail invoice (backlog P2).
            </p>
          </div>
        </div>
      </Card>

      <Card>
        <Toolbar>
          <Select
            value={String(pageSize)}
            onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1) }}
            className="w-32"
            aria-label="Baris per halaman"
          >
            <option value="10">10 / halaman</option>
            <option value="20">20 / halaman</option>
            <option value="50">50 / halaman</option>
          </Select>
          <Button variant="outline" onClick={exportList} disabled={!data || data.items.length === 0}>
            <Download className="h-4 w-4" /> Ekspor CSV
          </Button>
        </Toolbar>

        {isLoading && (
          <Table minW={1050}>
            <THead>
              <TR><TH>Kode</TH><TH>Tanggal</TH><TH>Invoice</TH><TH>Supplier</TH><TH>Gudang</TH><TH>Produk</TH><TH className="text-right">Total</TH><TH>Status</TH></TR>
            </THead>
            <TableSkeleton rows={6} cols={COLS} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? (
            <EmptyState
              title="Belum ada retur pembelian"
              description="Form retur dibuat dari dokumen faktur supplier melalui API — UI form retur per-baris menunggu endpoint detail invoice (backlog P2)."
            />
          )
          : (
            <>
              <Table minW={1050}>
                <THead>
                  <TR>
                    <TH>Kode</TH><TH>Tanggal</TH><TH>Invoice</TH><TH>Supplier</TH><TH>Gudang</TH><TH>Produk</TH>
                    <TH className="text-right">Total</TH><TH>Status</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.items.map((row) => {
                    const isOpen = expanded.has(row.id)
                    return (
                      <Fragment key={row.id}>
                        <TR>
                          <TD className="font-medium text-slate-900 dark:text-slate-100">{row.code}</TD>
                          <TD className="whitespace-nowrap">{formatDate(row.returnDate)}</TD>
                          <TD>{row.invoice.code}</TD>
                          <TD className="max-w-[280px]">
                            {row.invoice.supplier.name}
                            <span className="ml-1.5 text-xs text-slate-400">{row.invoice.supplier.code}</span>
                          </TD>
                          <TD>{row.warehouse.name}<span className="ml-1.5 text-xs text-slate-400">{row.warehouse.code}</span></TD>
                          <TD>
                            <button
                              type="button"
                              onClick={() => toggleRow(row.id)}
                              className="inline-flex items-center gap-1 text-indigo-600 hover:underline dark:text-indigo-400"
                              aria-expanded={isOpen}
                            >
                              <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                              {row.items.length} produk
                            </button>
                          </TD>
                          <TD className="whitespace-nowrap text-right font-medium tabular-nums">{formatRupiah(row.total)}</TD>
                          <TD className="whitespace-nowrap"><Badge status={row.status}>{statusLabel(row.status)}</Badge></TD>
                        </TR>
                        {isOpen && (
                          <TR>
                            <TD colSpan={COLS} className="bg-slate-50/70 dark:bg-slate-800/40">
                              <div className="space-y-3 px-1 py-1">
                                <div>
                                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Alasan Retur</p>
                                  <p className="mt-0.5 text-sm text-slate-700 dark:text-slate-300">{row.reason}</p>
                                </div>
                                <div>
                                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                    Baris Retur ({row.items.length})
                                  </p>
                                  <ul className="mt-1.5 space-y-1">
                                    {row.items.map((item) => (
                                      <li key={item.id} className="flex items-center justify-between gap-4 text-sm">
                                        <span className="text-slate-700 dark:text-slate-300">{item.product.code} — {item.product.name}</span>
                                        <span className="tabular-nums text-slate-500 dark:text-slate-400">Qty {formatNumber(item.qty)}</span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              </div>
                            </TD>
                          </TR>
                        )}
                      </Fragment>
                    )
                  })}
                </TBody>
              </Table>
              <Pagination page={data.pagination.page} pageSize={data.pagination.pageSize} total={data.pagination.total} onPageChange={setPage} />
            </>
          ))}
      </Card>
    </div>
  )
}
