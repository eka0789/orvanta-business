'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatRupiah, formatDate } from '@/lib/utils'
import { useToast } from '@/components/toast'
import { Button, Card, CardHeader, PageHeader, Field, Input, Select, LoadingState, ErrorState, EmptyState, Table, THead, TH, TBody, TR, TD, Badge, TableSkeleton, Pagination, statusLabel } from '@/components/ui'

interface MasterData {
  customers: { id: string; code: string; name: string; paymentTermDays: number }[]
  paymentAccounts: { id: string; code: string; name: string; type: string }[]
}

interface OpenInvoice {
  id: string; code: string; invoiceDate: string; dueDate: string; status: string
  total: string; paidAmount: string
}

interface PaymentRow {
  id: string; code: string; paymentDate: string; method: string; amount: string; status: string
  customer: { code: string; name: string }
  allocations: { amount: string; invoice: { code: string } }[]
}

const METHOD_LABELS: Record<string, string> = {
  CASH: 'Tunai',
  BANK_TRANSFER: 'Transfer Bank',
  OTHER: 'Lainnya',
}

function todayISO(): string {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

export default function SalesPaymentsPage() {
  const qc = useQueryClient()
  const toast = useToast()

  const { data: master, isLoading: masterLoading, error: masterError, refetch } = useQuery({ queryKey: ['master'], queryFn: () => api<MasterData>('/master') })

  const [customerId, setCustomerId] = useState('')
  const [paymentAccountId, setPaymentAccountId] = useState('')
  const [method, setMethod] = useState('BANK_TRANSFER')
  const [paymentDate, setPaymentDate] = useState(todayISO())
  const [reference, setReference] = useState('')
  const [allocations, setAllocations] = useState<Record<string, string>>({})

  const openInvoices = useQuery({
    queryKey: ['sales-open-invoices', customerId],
    queryFn: async () => {
      const [posted, partial] = await Promise.all([
        api<{ items: OpenInvoice[]; pagination: ApiPagination }>(`/sales/invoices${qs({ customerId, pageSize: 100, status: 'POSTED' })}`),
        api<{ items: OpenInvoice[]; pagination: ApiPagination }>(`/sales/invoices${qs({ customerId, pageSize: 100, status: 'PARTIALLY_PAID' })}`),
      ])
      return [...posted.items, ...partial.items]
    },
    enabled: !!customerId,
  })

  // Reset allocations when the selected customer changes.
  useEffect(() => {
    setAllocations({})
  }, [customerId])

  const [historyPage, setHistoryPage] = useState(1)
  const history = useQuery({
    queryKey: ['sales-payments', historyPage],
    queryFn: () => api<{ items: PaymentRow[]; pagination: ApiPagination }>(`/sales/payments${qs({ page: historyPage, pageSize: 10 })}`),
  })
  const historyHead = (
    <THead>
      <TR>
        <TH>Kode</TH><TH>Tanggal</TH><TH>Metode</TH><TH>Pelanggan</TH><TH>Alokasi</TH>
        <TH className="text-right">Jumlah</TH><TH>Status</TH>
      </TR>
    </THead>
  )

  const outstandingOf = (inv: OpenInvoice) => Math.max(0, (Number(inv.total) || 0) - (Number(inv.paidAmount) || 0))
  const totalAllocated = Math.round(
    Object.values(allocations).reduce((a, v) => a + (Number(v) || 0), 0) * 100,
  ) / 100

  const record = useMutation({
    mutationFn: () => api<{ id: string; code: string; status: string }>('/sales/payments', {
      method: 'POST',
      body: JSON.stringify({
        customerId,
        method,
        paymentAccountId,
        amount: totalAllocated,
        paymentDate,
        reference: reference.trim() || null,
        allocations: Object.entries(allocations)
          .map(([invoiceId, amount]) => ({ invoiceId, amount: Number(amount) || 0 }))
          .filter((al) => al.amount > 0),
      }),
    }),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ['sales-payments'] })
      qc.invalidateQueries({ queryKey: ['sales-invoices'] })
      qc.invalidateQueries({ queryKey: ['sales-open-invoices'] })
      setAllocations({})
      setReference('')
      toast.success('Pembayaran tercatat', `${result.code} • ${formatRupiah(totalAllocated)} dialokasikan.`)
    },
    onError: (e) => toast.error('Gagal mencatat pembayaran', e.message),
  })

  const submitPayment = (e: FormEvent) => {
    e.preventDefault()
    if (!customerId || !paymentAccountId) { toast.error('Data belum lengkap', 'Pelanggan dan akun pembayaran wajib dipilih.'); return }
    if (totalAllocated <= 0) { toast.error('Alokasi kosong', 'Alokasikan pembayaran ke minimal satu faktur.'); return }
    record.mutate()
  }

  if (masterLoading) return <LoadingState label="Memuat data master..." />
  if (masterError || !master) return <ErrorState message={masterError?.message} onRetry={refetch} />

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pembayaran Pelanggan"
        description="Catat penerimaan pembayaran dan alokasikan ke faktur"
      />

      <Card>
        <CardHeader title="Catat Pembayaran" subtitle="Jumlah mengikuti total alokasi faktur secara otomatis" />
        <form className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2" onSubmit={submitPayment}>
          <Field label="Pelanggan *">
            <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)} required>
              <option value="">— Pilih pelanggan —</option>
              {master.customers.map((c) => (
                <option key={c.id} value={c.id}>{c.code} — {c.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Akun Pembayaran *">
            <Select value={paymentAccountId} onChange={(e) => setPaymentAccountId(e.target.value)} required>
              <option value="">— Pilih akun —</option>
              {master.paymentAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>{acc.code} — {acc.name} ({acc.type === 'BANK' ? 'Bank' : 'Kas'})</option>
              ))}
            </Select>
          </Field>
          <Field label="Metode">
            <Select value={method} onChange={(e) => setMethod(e.target.value)}>
              {Object.entries(METHOD_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Tanggal">
            <Input type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
          </Field>
          <Field label="Referensi">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="No. transfer / bukti (opsional)" />
          </Field>
          <Field label="Jumlah (Rp) — otomatis dari alokasi">
            <Input value={totalAllocated ? String(totalAllocated) : '0'} readOnly className="bg-slate-50 tabular-nums dark:bg-slate-800" />
          </Field>

          <div className="sm:col-span-2">
            {customerId && openInvoices.isLoading && <LoadingState label="Memuat faktur terbuka..." />}
            {customerId && openInvoices.error && <ErrorState message={openInvoices.error.message} onRetry={openInvoices.refetch} />}
            {customerId && openInvoices.data && (openInvoices.data.length === 0 ? (
              <EmptyState title="Tidak ada faktur terbuka" description="Pelanggan ini tidak memiliki faktur POSTED atau PARTIALLY_PAID." />
            ) : (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800">
                <Table>
                  <THead>
                    <TR>
                      <TH>Faktur</TH><TH>Jatuh Tempo</TH><TH className="text-right">Total</TH>
                      <TH className="text-right">Dibayar</TH><TH className="text-right">Outstanding</TH>
                      <TH className="text-right">Alokasi (Rp)</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {openInvoices.data.map((inv) => {
                      const outstanding = outstandingOf(inv)
                      return (
                        <TR key={inv.id}>
                          <TD className="whitespace-nowrap">
                            <span className="font-medium text-slate-800 dark:text-slate-200">{inv.code}</span>
                            <span className="ml-1.5"><Badge status={inv.status}>{statusLabel(inv.status)}</Badge></span>
                          </TD>
                          <TD className="whitespace-nowrap">{formatDate(inv.dueDate)}</TD>
                          <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(inv.total)}</TD>
                          <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(inv.paidAmount)}</TD>
                          <TD className="whitespace-nowrap text-right tabular-nums font-medium">{formatRupiah(outstanding)}</TD>
                          <TD className="w-64">
                            <div className="flex items-center gap-1.5">
                              <Input
                                type="number" min="0" max={outstanding} step="100"
                                value={allocations[inv.id] ?? '0'}
                                onChange={(e) => setAllocations((m) => ({ ...m, [inv.id]: e.target.value }))}
                                className="flex-1"
                              />
                              <Button
                                type="button" variant="outline" size="sm" className="shrink-0"
                                disabled={outstanding <= 0}
                                onClick={() => setAllocations((m) => ({ ...m, [inv.id]: String(outstanding) }))}
                              >
                                Isi penuh
                              </Button>
                            </div>
                          </TD>
                        </TR>
                      )
                    })}
                  </TBody>
                </Table>
                <div className="border-t border-slate-100 px-4 py-3 text-right text-sm dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400">Total alokasi: </span>
                  <span className="font-semibold tabular-nums text-slate-900 dark:text-white">{formatRupiah(totalAllocated)}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="submit" loading={record.isPending} disabled={totalAllocated <= 0 || !customerId || !paymentAccountId}>
              Simpan Pembayaran
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <CardHeader title="Riwayat Pembayaran" />
        {history.isLoading && (
          <Table minW={1050}>
            {historyHead}
            <TableSkeleton rows={5} cols={7} />
          </Table>
        )}
        {history.error && <ErrorState message={history.error.message} onRetry={history.refetch} />}
        {history.data && (history.data.items.length === 0 ? (
          <EmptyState title="Belum ada pembayaran" description="Pembayaran pelanggan yang dicatat akan muncul di sini." />
        ) : (
          <>
            <Table minW={1050}>
              {historyHead}
              <TBody>
                {history.data.items.map((p) => (
                  <TR key={p.id}>
                    <TD className="font-medium text-slate-900 dark:text-slate-100">{p.code}</TD>
                    <TD className="whitespace-nowrap">{formatDate(p.paymentDate)}</TD>
                    <TD>{METHOD_LABELS[p.method] ?? p.method}</TD>
                    <TD className="max-w-[280px]">
                      <span className="font-medium text-slate-800 dark:text-slate-200">{p.customer.name}</span>
                      <span className="ml-1.5 text-xs text-slate-400">{p.customer.code}</span>
                    </TD>
                    <TD className="max-w-[280px] text-xs text-slate-500 dark:text-slate-400">
                      {p.allocations.map((al, i) => `${i > 0 ? ', ' : ''}${al.invoice.code}: ${formatRupiah(al.amount)}`)}
                    </TD>
                    <TD className="whitespace-nowrap text-right tabular-nums font-medium">{formatRupiah(p.amount)}</TD>
                    <TD className="whitespace-nowrap"><Badge status={p.status}>{statusLabel(p.status)}</Badge></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination
              page={historyPage}
              pageSize={history.data.pagination.pageSize}
              total={history.data.pagination.total}
              onPageChange={setHistoryPage}
            />
          </>
        ))}
      </Card>
    </div>
  )
}
