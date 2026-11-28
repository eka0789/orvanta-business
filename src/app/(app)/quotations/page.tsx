'use client'

import { useState, type FormEvent } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatRupiah, formatDate } from '@/lib/utils'
import { exportCsv } from '@/lib/export-csv'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { Button, Card, CardHeader, PageHeader, ErrorState, EmptyState, Table, THead, TH, TBody, TR, TD, Badge, Input, Select, Textarea, Field, Toolbar, Pagination, TableSkeleton } from '@/components/ui'
import { Plus, Download, Send, Check, X, ArrowRightLeft, Trash2 } from 'lucide-react'

interface QuotationRow {
  id: string
  code: string
  quotationDate: string
  validUntil: string
  status: string
  subtotal: string
  taxAmount: string
  total: string
  customer: { id: string; code: string; name: string } | null
  lead: { id: string; name: string; company: string | null } | null
  _count: { items: number }
}

interface MasterData {
  customers: { id: string; code: string; name: string }[]
}

interface LeadOption {
  id: string
  name: string
  company: string | null
  status: string
}

interface ProductOption {
  id: string
  code: string
  name: string
  defaultPrice: string
}

interface LineItem {
  productId: string
  qty: string
  price: string
  discountPercent: string
  taxRatePercent: string
}

const STATUS_FILTERS: Record<string, string> = {
  DRAFT: 'Draf',
  SENT: 'Dikirim',
  ACCEPTED: 'Diterima',
  REJECTED: 'Ditolak',
  CONVERTED: 'Dikonversi',
}

const emptyLine: LineItem = { productId: '', qty: '', price: '', discountPercent: '0', taxRatePercent: '11' }

/** Mirrors server computeItemTotals: qty*price*(1-disc%) → 2dp. */
function lineSubtotal(line: LineItem): number {
  const qty = Number(line.qty) || 0
  const price = Number(line.price) || 0
  const disc = Number(line.discountPercent) || 0
  return Math.round(qty * price * (1 - disc / 100) * 100) / 100
}

function lineTax(line: LineItem): number {
  return Math.round(lineSubtotal(line) * ((Number(line.taxRatePercent) || 0) / 100) * 100) / 100
}

export default function QuotationsPage() {
  const toast = useToast()
  const confirm = useConfirm()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [customerId, setCustomerId] = useState('')
  const [leadId, setLeadId] = useState('')
  const [validUntil, setValidUntil] = useState('')
  const [notes, setNotes] = useState('')
  const [items, setItems] = useState<LineItem[]>([{ ...emptyLine }])

  const { data: master } = useQuery({ queryKey: ['master'], queryFn: () => api<MasterData>('/master') })
  const { data: leadData } = useQuery({
    queryKey: ['leads', 'options'],
    queryFn: () => api<{ items: LeadOption[] }>(`/leads?pageSize=200`),
    enabled: formOpen,
  })
  const { data: productData } = useQuery({
    queryKey: ['products', 'active'],
    queryFn: () => api<{ items: ProductOption[] }>(`/products${qs({ pageSize: 100, status: 'ACTIVE' })}`),
    enabled: formOpen,
  })

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['quotations', page, status],
    queryFn: () => api<{ items: QuotationRow[]; pagination: ApiPagination }>(
      `/quotations${qs({ page, pageSize: 25, status: status || undefined })}`,
    ),
  })

  const invalidate = () => qc.invalidateQueries({ queryKey: ['quotations'] })

  const action = useMutation({
    mutationFn: (v: { id: string; action: 'send' | 'accept' | 'reject' | 'convert' }) =>
      api<{ code?: string; salesOrder?: { id: string; code: string; status: string } }>(
        `/quotations/${v.id}`,
        { method: 'POST', body: JSON.stringify({ action: v.action }) },
      ),
    onSuccess: (res, v) => {
      invalidate()
      if (v.action === 'convert' && res.salesOrder) {
        toast.success('Berhasil dikonversi', `Sales Order ${res.salesOrder.code} dibuat sebagai DRAFT.`)
      } else if (v.action === 'send') {
        toast.success('Quotation dikirim', `${res.code ?? ''} berstatus Dikirim.`)
      } else if (v.action === 'accept') {
        toast.success('Quotation diterima', `${res.code ?? ''} berstatus Diterima.`)
      } else {
        toast.success('Quotation ditolak', `${res.code ?? ''} berstatus Ditolak.`)
      }
    },
    onError: (e) => toast.error('Gagal memproses quotation', e.message),
  })

  const create = useMutation({
    mutationFn: () => api<{ id: string; code: string; status: string }>('/quotations', {
      method: 'POST',
      body: JSON.stringify({
        customerId: customerId || undefined,
        leadId: leadId || undefined,
        validUntil,
        notes: notes.trim() || null,
        items: items.map((l) => ({
          productId: l.productId,
          qty: Number(l.qty),
          price: Number(l.price),
          discountPercent: Number(l.discountPercent) || 0,
          taxRatePercent: Number(l.taxRatePercent) || 0,
        })),
      }),
    }),
    onSuccess: (q) => {
      invalidate()
      toast.success('Quotation dibuat', `${q.code} tersimpan sebagai DRAFT.`)
      closeForm()
    },
    onError: (e) => toast.error('Gagal membuat quotation', e.message),
  })

  const closeForm = () => {
    setFormOpen(false)
    setCustomerId('')
    setLeadId('')
    setValidUntil('')
    setNotes('')
    setItems([{ ...emptyLine }])
  }

  const setLine = (index: number, patch: Partial<LineItem>) => {
    setItems((lines) => lines.map((l, i) => (i === index ? { ...l, ...patch } : l)))
  }

  const pickProduct = (index: number, productId: string) => {
    const product = (productData?.items ?? []).find((p) => p.id === productId)
    setLine(index, { productId, price: product ? product.defaultPrice : '' })
  }

  const removeLine = async (index: number) => {
    const line = items[index]
    const hasData = !!line.productId || Number(line.qty) > 0 || Number(line.price) > 0
    if (hasData) {
      const ok = await confirm({
        title: 'Hapus baris item?',
        message: 'Data produk, qty, dan harga pada baris ini akan dibuang.',
        confirmLabel: 'Hapus Baris',
        danger: true,
      })
      if (ok === null) return
    }
    setItems((lines) => (lines.length > 1 ? lines.filter((_, j) => j !== index) : lines))
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!!customerId === !!leadId) { toast.error('Data belum lengkap', 'Pilih Customer ATAU Lead (satu saja).'); return }
    if (!validUntil) { toast.error('Data belum lengkap', 'Tanggal berlaku hingga wajib diisi.'); return }
    const valid = items.every((l) => l.productId && Number(l.qty) > 0 && Number(l.price) >= 0)
    if (!valid || items.length === 0) { toast.error('Item belum valid', 'Setiap baris butuh produk, qty > 0, dan harga valid.'); return }
    create.mutate()
  }

  const exportList = () => {
    if (!data || data.items.length === 0) {
      toast.info('Tidak ada data', 'Tidak ada quotation pada tampilan ini untuk diekspor.')
      return
    }
    exportCsv(
      'quotations',
      ['Kode', 'Tanggal', 'Berlaku Hingga', 'Pelanggan/Lead', 'Jumlah Item', 'Subtotal', 'PPN', 'Total', 'Status'],
      data.items.map((row) => [
        row.code,
        formatDate(row.quotationDate),
        formatDate(row.validUntil),
        row.customer ? `${row.customer.code} - ${row.customer.name}` : row.lead?.name ?? '',
        row._count.items,
        Number(row.subtotal) || 0,
        Number(row.taxAmount) || 0,
        Number(row.total) || 0,
        STATUS_FILTERS[row.status] ?? row.status,
      ]),
    )
    toast.success('Ekspor CSV berhasil', `${data.items.length} quotation pada halaman ini diekspor.`)
  }

  const subtotalSum = items.reduce((a, l) => a + lineSubtotal(l), 0)
  const taxSum = items.reduce((a, l) => a + lineTax(l), 0)

  const tableHead = (
    <THead>
      <TR>
        <TH>Kode</TH><TH>Tanggal</TH><TH>Berlaku Hingga</TH><TH>Pelanggan / Lead</TH>
        <TH className="text-right">Item</TH><TH className="text-right">Total</TH><TH>Status</TH><TH className="text-right">Aksi</TH>
      </TR>
    </THead>
  )

  const canAct = (row: QuotationRow, act: 'send' | 'accept' | 'reject' | 'convert'): boolean => {
    if (act === 'send') return row.status === 'DRAFT'
    if (act === 'accept' || act === 'reject') return row.status === 'DRAFT' || row.status === 'SENT'
    return row.status === 'ACCEPTED'
  }

  const actionButton = (row: QuotationRow, act: 'send' | 'accept' | 'reject' | 'convert') => {
    if (!canAct(row, act)) return null
    const cfg = {
      send: { icon: Send, label: 'Kirim', title: 'Kirim quotation ke pelanggan/lead', cls: 'text-indigo-600 dark:text-indigo-400' },
      accept: { icon: Check, label: 'Terima', title: 'Tandai quotation diterima', cls: 'text-emerald-600 dark:text-emerald-400' },
      reject: { icon: X, label: 'Tolak', title: 'Tandai quotation ditolak', cls: 'text-rose-600 dark:text-rose-400' },
      convert: { icon: ArrowRightLeft, label: 'Convert ke SO', title: 'Buat Sales Order dari quotation ini', cls: 'text-slate-700 dark:text-slate-300' },
    }[act]
    const Icon = cfg.icon
    return (
      <Button
        variant="ghost"
        size="sm"
        className={cfg.cls}
        title={cfg.title}
        loading={action.isPending && action.variables?.id === row.id && action.variables?.action === act}
        onClick={() => action.mutate({ id: row.id, action: act })}
      >
        <Icon className="h-3.5 w-3.5" /> {cfg.label}
      </Button>
    )
  }

  return (
    <div>
      <PageHeader
        title="Quotations"
        description="Penawaran harga untuk customer/lead, dapat dikonversi menjadi Sales Order"
        action={(
          <>
            <Button variant="outline" onClick={exportList} disabled={!data || data.items.length === 0}>
              <Download className="h-4 w-4" /> Ekspor CSV
            </Button>
            {!formOpen && <Button onClick={() => setFormOpen(true)}><Plus className="h-4 w-4" /> Quotation Baru</Button>}
          </>
        )}
      />

      {formOpen && (
        <Card className="mb-5">
          <CardHeader
            title="Quotation Baru"
            subtitle="Pilih Customer ATAU Lead sebagai penerima penawaran"
            action={<Button variant="ghost" size="sm" onClick={closeForm}>Batal</Button>}
          />
          <form onSubmit={submit}>
            <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-3">
              <Field label="Customer">
                <Select
                  value={customerId}
                  onChange={(e) => { setCustomerId(e.target.value); if (e.target.value) setLeadId('') }}
                >
                  <option value="">— Pilih customer —</option>
                  {(master?.customers ?? []).map((c) => (
                    <option key={c.id} value={c.id}>{c.code} — {c.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Lead">
                <Select
                  value={leadId}
                  onChange={(e) => { setLeadId(e.target.value); if (e.target.value) setCustomerId('') }}
                >
                  <option value="">— Pilih lead —</option>
                  {(leadData?.items ?? []).filter((l) => l.status !== 'WON' && l.status !== 'LOST').map((l) => (
                    <option key={l.id} value={l.id}>{l.name}{l.company ? ` — ${l.company}` : ''}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Berlaku Hingga *">
                <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} required />
              </Field>
              <div className="sm:col-span-3">
                <Field label="Catatan">
                  <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Syarat pembayaran, catatan penawaran, dll. (opsional)" />
                </Field>
              </div>
            </div>

            <div className="border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center justify-between px-5 py-3">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">Item Penawaran</p>
                <Button type="button" variant="outline" size="sm" onClick={() => setItems((lines) => [...lines, { ...emptyLine }])}>
                  <Plus className="h-3.5 w-3.5" /> Tambah Item
                </Button>
              </div>
              <div className="space-y-3 px-5 pb-5">
                {items.map((line, i) => (
                  <div key={i} className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                    <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-12">
                      <div className="sm:col-span-4">
                        <Field label={`Produk #${i + 1} *`}>
                          <Select value={line.productId} onChange={(e) => pickProduct(i, e.target.value)} required>
                            <option value="">— Pilih produk —</option>
                            {(productData?.items ?? []).map((p) => (
                              <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
                            ))}
                          </Select>
                        </Field>
                      </div>
                      <div className="sm:col-span-2">
                        <Field label="Qty *">
                          <Input type="number" min="0" step="1" value={line.qty} onChange={(e) => setLine(i, { qty: e.target.value })} placeholder="0" required />
                        </Field>
                      </div>
                      <div className="sm:col-span-2">
                        <Field label="Harga (Rp) *">
                          <Input type="number" min="0" step="100" value={line.price} onChange={(e) => setLine(i, { price: e.target.value })} placeholder="0" required />
                        </Field>
                      </div>
                      <div className="sm:col-span-1">
                        <Field label="Disc %">
                          <Input type="number" min="0" max="100" step="0.01" value={line.discountPercent} onChange={(e) => setLine(i, { discountPercent: e.target.value })} />
                        </Field>
                      </div>
                      <div className="sm:col-span-1">
                        <Field label="Pajak %">
                          <Input type="number" min="0" max="100" step="0.01" value={line.taxRatePercent} onChange={(e) => setLine(i, { taxRatePercent: e.target.value })} />
                        </Field>
                      </div>
                      <div className="flex justify-end sm:col-span-1">
                        <Button
                          type="button" variant="ghost" size="icon" aria-label="Hapus baris"
                          onClick={() => void removeLine(i)}
                          disabled={items.length <= 1}
                        >
                          <Trash2 className="h-4 w-4 text-rose-500" />
                        </Button>
                      </div>
                    </div>
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                      Subtotal baris: <span className="font-medium tabular-nums text-slate-700 dark:text-slate-300">{formatRupiah(lineSubtotal(line))}</span>
                    </p>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-x-8 gap-y-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
                <div className="text-right">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Subtotal</p>
                  <p className="text-sm font-medium tabular-nums text-slate-800 dark:text-slate-200">{formatRupiah(subtotalSum)}</p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">PPN</p>
                  <p className="text-sm font-medium tabular-nums text-slate-800 dark:text-slate-200">{formatRupiah(taxSum)}</p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Total</p>
                  <p className="text-base font-semibold tabular-nums text-slate-900 dark:text-white">{formatRupiah(subtotalSum + taxSum)}</p>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3 dark:border-slate-800">
              <Button type="button" variant="outline" onClick={closeForm}>Batal</Button>
              <Button type="submit" loading={create.isPending}>Simpan Quotation</Button>
            </div>
          </form>
        </Card>
      )}

      <Card>
        <Toolbar>
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }} className="w-44">
            <option value="">Semua status</option>
            {Object.entries(STATUS_FILTERS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </Select>
        </Toolbar>

        {isLoading && (
          <Table>
            {tableHead}
            <TableSkeleton rows={6} cols={8} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? <EmptyState title="Belum ada quotation" description="Buat penawaran pertama untuk customer atau lead Anda." />
          : (
            <>
              <Table>
                {tableHead}
                <TBody>
                  {data.items.map((row) => (
                    <TR key={row.id}>
                      <TD className="font-medium text-slate-900 dark:text-slate-100">{row.code}</TD>
                      <TD>{formatDate(row.quotationDate)}</TD>
                      <TD>{formatDate(row.validUntil)}</TD>
                      <TD>
                        {row.customer
                          ? (<><span className="font-medium text-slate-800 dark:text-slate-200">{row.customer.name}</span><span className="ml-1.5 text-xs text-slate-400">{row.customer.code}</span></>)
                          : (<><span className="text-slate-800 dark:text-slate-200">{row.lead?.name ?? '—'}</span>{row.lead?.company && <span className="ml-1.5 text-xs text-slate-400">Lead</span>}</>)}
                      </TD>
                      <TD className="text-right tabular-nums">{row._count.items}</TD>
                      <TD className="text-right tabular-nums font-medium">{formatRupiah(row.total)}</TD>
                      <TD><Badge status={row.status}>{STATUS_FILTERS[row.status] ?? row.status}</Badge></TD>
                      <TD>
                        <div className="flex justify-end gap-1">
                          {actionButton(row, 'send')}
                          {actionButton(row, 'accept')}
                          {actionButton(row, 'reject')}
                          {actionButton(row, 'convert')}
                        </div>
                      </TD>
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
