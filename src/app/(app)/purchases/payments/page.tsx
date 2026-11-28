'use client'

import { useEffect, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatRupiah, formatDate } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { Button, Card, CardHeader, PageHeader, ErrorState, EmptyState, Field, Input, Select, Table, THead, TH, TBody, TR, TD, Badge, Pagination, TableSkeleton, statusLabel } from '@/components/ui'
import { useToast } from '@/components/toast'
import { Wallet, Wand2 } from 'lucide-react'

interface OpenInvoice {
  id: string
  code: string
  dueDate: string
  status: string
  total: string
  paidAmount: string
}

interface PaymentRow {
  id: string
  code: string
  paymentDate: string
  method: string
  amount: string
  reference: string | null
  status: string
  supplier: { code: string; name: string }
  allocations: { id: string; invoiceId: string; amount: string; invoice: { code: string } }[]
}

interface MasterData {
  suppliers: { id: string; code: string; name: string }[]
  paymentAccounts: { id: string; code: string; name: string; type: string }[]
}

const METHOD_OPTIONS = [
  { value: 'CASH', label: 'Tunai' },
  { value: 'BANK_TRANSFER', label: 'Transfer Bank' },
  { value: 'OTHER', label: 'Lainnya' },
] as const

const METHOD_LABELS: Record<string, string> = {
  CASH: 'Tunai',
  BANK_TRANSFER: 'Transfer Bank',
  OTHER: 'Lainnya',
}

function todayISO(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function outstandingOf(inv: OpenInvoice): number {
  return Math.max(0, (Number(inv.total) || 0) - (Number(inv.paidAmount) || 0))
}

export default function SupplierPaymentsPage() {
  const qc = useQueryClient()
  const can = useCan()
  const toast = useToast()

  const [supplierId, setSupplierId] = useState('')
  const [paymentAccountId, setPaymentAccountId] = useState('')
  const [method, setMethod] = useState<string>('BANK_TRANSFER')
  const [paymentDate, setPaymentDate] = useState(todayISO())
  const [reference, setReference] = useState('')
  const [allocs, setAllocs] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  const [historyPage, setHistoryPage] = useState(1)

  const { data: master } = useQuery({ queryKey: ['master'], queryFn: () => api<MasterData>('/master') })

  // invoice terbuka untuk supplier terpilih (target alokasi)
  const { data: openInvoices, isLoading: invoicesLoading } = useQuery({
    queryKey: ['supplier-invoices', 'open-by-supplier', supplierId],
    queryFn: () => api<{ items: OpenInvoice[]; pagination: ApiPagination }>(`/purchases/invoices${qs({ supplierId, open: 'true', pageSize: 100 })}`),
    enabled: !!supplierId,
  })

  const { data: history, isLoading: historyLoading, error: historyError, refetch: refetchHistory } = useQuery({
    queryKey: ['supplier-payments', historyPage],
    queryFn: () => api<{ items: PaymentRow[]; pagination: ApiPagination }>(`/purchases/payments${qs({ page: historyPage, pageSize: 10 })}`),
  })

  useEffect(() => {
    if (master) {
      if (!supplierId) setSupplierId(master.suppliers[0]?.id ?? '')
      if (!paymentAccountId) setPaymentAccountId(master.paymentAccounts[0]?.id ?? '')
    }
  }, [master, supplierId, paymentAccountId])

  const invoiceRows = openInvoices?.items ?? []
  const allocTotal = invoiceRows.reduce((a, inv) => a + (Number(allocs[inv.id]) || 0), 0)

  const setAllocation = (invoiceId: string, value: string) => {
    setAllocs((m) => ({ ...m, [invoiceId]: value }))
  }

  const fillFull = (invoiceId: string, outstanding: number) => {
    setAllocs((m) => ({ ...m, [invoiceId]: String(outstanding) }))
  }

  const submit = useMutation({
    mutationFn: () => api<{ id: string; code: string }>('/purchases/payments', {
      method: 'POST',
      body: JSON.stringify({
        supplierId,
        method,
        paymentAccountId,
        amount: allocTotal,
        paymentDate,
        reference: reference.trim() || null,
        allocations: invoiceRows
          .map((inv) => ({ invoiceId: inv.id, amount: Number(allocs[inv.id]) || 0 }))
          .filter((a) => a.amount > 0),
      }),
    }),
    onSuccess: (result) => {
      setAllocs({})
      setReference('')
      qc.invalidateQueries({ queryKey: ['supplier-payments'] })
      qc.invalidateQueries({ queryKey: ['supplier-invoices'] })
      toast.success('Pembayaran terposting', `Pembayaran ${result.code} sebesar ${formatRupiah(allocTotal)} berhasil dibuat.`)
    },
    onError: (e) => toast.error('Gagal', e.message),
  })

  const validateAndSubmit = () => {
    setFormError(null)
    if (!supplierId) { setFormError('Pilih supplier terlebih dahulu.'); return }
    if (!paymentAccountId) { setFormError('Pilih akun pembayaran terlebih dahulu.'); return }
    if (allocTotal <= 0) { setFormError('Total alokasi harus lebih besar dari 0.'); return }
    for (const inv of invoiceRows) {
      const a = Number(allocs[inv.id]) || 0
      if (a < 0) { setFormError(`Alokasi faktur ${inv.code} tidak boleh negatif.`); return }
      if (a > outstandingOf(inv)) {
        setFormError(`Alokasi faktur ${inv.code} melebihi outstanding (${formatRupiah(outstandingOf(inv))}).`)
        return
      }
    }
    submit.mutate()
  }

  const canSubmit = can('purchasing.payment.create') && !!supplierId && !!paymentAccountId && allocTotal > 0

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pembayaran Supplier"
        description="Bayar faktur supplier dengan alokasi per faktur"
      />

      {formError && (
        <div className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-300">{formError}</div>
      )}

      <Card>
        <CardHeader title="Form Pembayaran" subtitle="Pilih supplier, lalu alokasikan pembayaran ke faktur yang belum lunas" />
        <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Supplier *">
            <Select value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setAllocs({}); setFormError(null) }}>
              <option value="">— Pilih supplier —</option>
              {master?.suppliers.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
            </Select>
          </Field>
          <Field label="Akun Pembayaran *">
            <Select value={paymentAccountId} onChange={(e) => setPaymentAccountId(e.target.value)}>
              <option value="">— Pilih akun —</option>
              {master?.paymentAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name} ({a.type})</option>)}
            </Select>
          </Field>
          <Field label="Metode">
            <Select value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHOD_OPTIONS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </Select>
          </Field>
          <Field label="Tanggal Pembayaran">
            <Input type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
          </Field>
          <Field label="Referensi">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="No. cek/giro/bukti transfer (opsional)" />
          </Field>
          <Field label="Jumlah">
            <Input readOnly value={formatRupiah(allocTotal)} className="bg-slate-50 tabular-nums dark:bg-slate-800" aria-label="Jumlah pembayaran" />
          </Field>
        </div>

        <div className="border-t border-slate-100 dark:border-slate-800">
          <div className="px-5 py-3">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Alokasi per Faktur</p>
          </div>
          {!supplierId ? (
            <EmptyState title="Pilih supplier" description="Daftar faktur terbuka akan muncul setelah supplier dipilih." />
          ) : invoicesLoading ? (
            <Table>
              <THead>
                <TR><TH>Kode Faktur</TH><TH>Jatuh Tempo</TH><TH>Status</TH><TH className="text-right">Outstanding</TH><TH className="text-right">Alokasi</TH></TR>
              </THead>
              <TableSkeleton rows={4} cols={5} />
            </Table>
          ) : invoiceRows.length === 0 ? (
            <EmptyState title="Tidak ada faktur terbuka" description="Supplier ini tidak memiliki faktur yang belum lunas." />
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Kode Faktur</TH><TH>Jatuh Tempo</TH><TH>Status</TH>
                  <TH className="text-right">Outstanding</TH><TH className="text-right">Alokasi</TH>
                </TR>
              </THead>
              <TBody>
                {invoiceRows.map((inv) => {
                  const outstanding = outstandingOf(inv)
                  return (
                    <TR key={inv.id}>
                      <TD className="font-medium text-slate-900 dark:text-slate-100">{inv.code}</TD>
                      <TD className="whitespace-nowrap">{formatDate(inv.dueDate)}</TD>
                      <TD className="whitespace-nowrap"><Badge status={inv.status}>{statusLabel(inv.status)}</Badge></TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(outstanding)}</TD>
                      <TD>
                        <div className="flex items-center justify-end gap-2">
                          <Input
                            type="number"
                            min="0"
                            max={String(outstanding)}
                            step="any"
                            value={allocs[inv.id] ?? '0'}
                            onChange={(e) => setAllocation(inv.id, e.target.value)}
                            className="w-32 text-right"
                            aria-label={`Alokasi ${inv.code}`}
                          />
                          <Button variant="outline" size="sm" onClick={() => fillFull(inv.id, outstanding)} disabled={outstanding <= 0}>
                            <Wand2 className="h-3.5 w-3.5" /> Penuh
                          </Button>
                        </div>
                      </TD>
                    </TR>
                  )
                })}
              </TBody>
            </Table>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-4 dark:border-slate-800">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Total alokasi: <span className="font-semibold tabular-nums text-slate-800 dark:text-slate-200">{formatRupiah(allocTotal)}</span>
            </p>
            <Button onClick={validateAndSubmit} disabled={!canSubmit} loading={submit.isPending}>
              <Wallet className="h-4 w-4" /> Posting Pembayaran
            </Button>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title="Riwayat Pembayaran" subtitle="Pembayaran supplier yang sudah diposting" />
        {historyLoading ? (
          <Table minW={1050}>
            <THead>
              <TR><TH>Kode</TH><TH>Tanggal</TH><TH>Supplier</TH><TH>Metode</TH><TH>Faktur</TH><TH>Referensi</TH><TH className="text-right">Jumlah</TH><TH>Status</TH></TR>
            </THead>
            <TableSkeleton rows={5} cols={8} />
          </Table>
        ) : historyError ? (
          <ErrorState message={historyError.message} onRetry={refetchHistory} />
        ) : history && history.items.length === 0 ? (
          <EmptyState title="Belum ada pembayaran" description="Riwayat pembayaran supplier akan muncul di sini." />
        ) : history ? (
          <>
            <Table minW={1050}>
              <THead>
                <TR>
                  <TH>Kode</TH><TH>Tanggal</TH><TH>Supplier</TH><TH>Metode</TH><TH>Faktur</TH><TH>Referensi</TH>
                  <TH className="text-right">Jumlah</TH><TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {history.items.map((p) => (
                  <TR key={p.id}>
                    <TD className="font-medium text-slate-900 dark:text-slate-100">{p.code}</TD>
                    <TD className="whitespace-nowrap">{formatDate(p.paymentDate)}</TD>
                    <TD className="max-w-[280px]">{p.supplier.name}<span className="ml-1.5 text-xs text-slate-400">{p.supplier.code}</span></TD>
                    <TD>{METHOD_LABELS[p.method] ?? p.method}</TD>
                    <TD className="max-w-[280px]">
                      <span className="text-xs text-slate-600 dark:text-slate-400">
                        {p.allocations.map((a) => a.invoice.code).join(', ') || '—'}
                      </span>
                    </TD>
                    <TD>{p.reference ?? '—'}</TD>
                    <TD className="whitespace-nowrap text-right font-medium tabular-nums">{formatRupiah(p.amount)}</TD>
                    <TD className="whitespace-nowrap"><Badge status={p.status}>{statusLabel(p.status)}</Badge></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination page={history.pagination.page} pageSize={history.pagination.pageSize} total={history.pagination.total} onPageChange={setHistoryPage} />
          </>
        ) : null}
      </Card>
    </div>
  )
}
