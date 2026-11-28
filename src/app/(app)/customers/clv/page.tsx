'use client'

import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { formatRupiah, formatDate } from '@/lib/utils'
import { exportCsv } from '@/lib/export-csv'
import { useToast } from '@/components/toast'
import { Button, Card, PageHeader, ErrorState, EmptyState, Table, THead, TH, TBody, TR, TD, TableSkeleton } from '@/components/ui'
import { Download } from 'lucide-react'

interface ClvRow {
  customerId: string
  code: string
  name: string
  invoiceCount: number
  total: string
  realized: string
  firstInvoiceDate: string | null
  lastInvoiceDate: string | null
}

export default function CustomerClvPage() {
  const toast = useToast()
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['customers-clv'],
    queryFn: () => api<{ items: ClvRow[] }>('/customers/clv'),
  })

  const exportList = () => {
    if (!data || data.items.length === 0) {
      toast.info('Tidak ada data', 'Belum ada invoice terposting untuk dihitung CLV.')
      return
    }
    exportCsv(
      'customer-lifetime-value',
      ['Pelanggan', 'Kode', 'Jumlah Invoice', 'Total Nilai (CLV)', 'Realized (Dibayar)', 'Invoice Pertama', 'Invoice Terakhir'],
      data.items.map((row) => [
        `${row.code} - ${row.name}`,
        row.invoiceCount,
        Number(row.total) || 0,
        Number(row.realized) || 0,
        row.firstInvoiceDate ? formatDate(row.firstInvoiceDate) : '',
        row.lastInvoiceDate ? formatDate(row.lastInvoiceDate) : '',
      ]),
    )
    toast.success('Ekspor CSV berhasil', `${data.items.length} pelanggan diekspor.`)
  }

  return (
    <div>
      <PageHeader
        title="Customer Lifetime Value"
        description="Total nilai belanja pelanggan dari invoice terposting beserta nilai yang sudah dibayar"
        action={(
          <Button variant="outline" onClick={exportList} disabled={!data || data.items.length === 0}>
            <Download className="h-4 w-4" /> Ekspor CSV
          </Button>
        )}
      />
      <Card>
        {isLoading && (
          <Table>
            <THead>
              <TR><TH>Pelanggan</TH><TH className="text-right">Invoice</TH><TH className="text-right">Total Nilai</TH><TH className="text-right">Realized</TH><TH>Pertama</TH><TH>Terakhir</TH></TR>
            </THead>
            <TableSkeleton rows={6} cols={6} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? <EmptyState title="Belum ada data CLV" description="CLV dihitung dari invoice penjualan yang sudah terposting (POSTED/PARTIALLY_PAID/PAID)." />
          : (
            <Table>
              <THead>
                <TR>
                  <TH>Pelanggan</TH>
                  <TH className="text-right">Invoice</TH>
                  <TH className="text-right">Total Nilai (CLV)</TH>
                  <TH className="text-right">Realized (Dibayar)</TH>
                  <TH>Pertama</TH>
                  <TH>Terakhir</TH>
                </TR>
              </THead>
              <TBody>
                {data.items.map((row) => (
                  <TR key={row.customerId}>
                    <TD className="max-w-[280px]">
                      <span className="font-medium text-slate-900 dark:text-slate-100">{row.name}</span>
                      <span className="ml-1.5 text-xs text-slate-400">{row.code}</span>
                    </TD>
                    <TD className="whitespace-nowrap text-right tabular-nums">{row.invoiceCount}</TD>
                    <TD className="whitespace-nowrap text-right font-medium tabular-nums">{formatRupiah(row.total)}</TD>
                    <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(row.realized)}</TD>
                    <TD className="whitespace-nowrap">{formatDate(row.firstInvoiceDate)}</TD>
                    <TD className="whitespace-nowrap">{formatDate(row.lastInvoiceDate)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          ))}
      </Card>
    </div>
  )
}
