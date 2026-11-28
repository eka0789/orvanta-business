'use client'

import { useState, type FormEvent } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatRupiah, formatDate } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { exportCsv } from '@/lib/export-csv'
import { Button, Card, CardHeader, PageHeader, ErrorState, EmptyState, Field, Input, Select, Textarea, Table, THead, TH, TBody, TR, TD, Badge, Toolbar, Pagination, TableSkeleton, statusLabel } from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { FileDown, Plus, Send, CheckCircle2 } from 'lucide-react'

interface ExpenseRow {
  id: string; code: string; expenseDate: string; amount: string; taxAmount: string
  description: string; status: string; journalEntryId: string | null; creatorName: string | null
  categoryAccount: { code: string; name: string } | null
  paymentAccount: { code: string; name: string } | null
}

interface AccountOption { id: string; code: string; name: string; type: string }
interface PaymentAccountOption { id: string; code: string; name: string; accountId: string }

const STATUS_OPTIONS = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'POSTED'] as const

export default function ExpensesPage() {
  const qc = useQueryClient()
  const can = useCan()
  const toast = useToast()
  const confirm = useConfirm()

  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [expenseDate, setExpenseDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [categoryAccountId, setCategoryAccountId] = useState('')
  const [paymentAccountId, setPaymentAccountId] = useState('')
  const [amount, setAmount] = useState('')
  const [taxAmount, setTaxAmount] = useState('0')
  const [description, setDescription] = useState('')
  const [formError, setFormError] = useState<string | null>(null)

  const { data: master } = useQuery({
    queryKey: ['master'],
    queryFn: () => api<{ accounts: AccountOption[]; paymentAccounts: PaymentAccountOption[] }>('/master'),
  })
  const expenseAccounts = (master?.accounts ?? []).filter((a) => a.type === 'EXPENSE')

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['expenses', page, status],
    queryFn: () => api<{ items: ExpenseRow[]; pagination: ApiPagination }>(`/expenses${qs({ page, pageSize: 20, status: status || undefined })}`),
  })

  const invalidate = () => qc.invalidateQueries({ queryKey: ['expenses'] })

  const create = useMutation({
    mutationFn: () => api('/expenses', {
      method: 'POST',
      body: JSON.stringify({
        expenseDate,
        categoryAccountId,
        paymentAccountId,
        amount: Number(amount) || 0,
        taxAmount: Number(taxAmount) || 0,
        description: description.trim(),
      }),
    }),
    onSuccess: () => {
      invalidate()
      setShowForm(false)
      setCategoryAccountId('')
      setPaymentAccountId('')
      setAmount('')
      setTaxAmount('0')
      setDescription('')
      toast.success('Expense dibuat', 'Biaya tersimpan sebagai Draft.')
    },
    onError: (e) => toast.error('Gagal', e.message),
  })

  const submitApproval = useMutation({
    mutationFn: (expenseId: string) => api<{ expense: { id: string; status: string }; approvalCreated: boolean }>('/expenses', {
      method: 'PUT',
      body: JSON.stringify({ expenseId }),
    }),
    onSuccess: (result) => {
      invalidate()
      toast.success('Approval diajukan', result.approvalCreated
        ? 'Expense diajukan ke alur approval.'
        : 'Expense langsung disetujui (tidak ada level approval yang dikonfigurasi).')
    },
    onError: (e) => toast.error('Gagal', e.message),
  })

  const post = useMutation({
    mutationFn: (id: string) => api<{ id: string; code: string; journalEntryId: string }>(`/expenses/${id}/post`, {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({}),
    }),
    onSuccess: (result) => {
      invalidate()
      toast.success('Terposting', `Expense ${result.code} berhasil diposting ke jurnal.`)
    },
    onError: (e) => toast.error('Gagal', e.message),
  })

  const submitCreate = (e: FormEvent) => {
    e.preventDefault()
    setFormError(null)
    if (!expenseDate) { setFormError('Tanggal expense wajib diisi.'); return }
    if (!categoryAccountId) { setFormError('Pilih kategori beban.'); return }
    if (!paymentAccountId) { setFormError('Pilih akun pembayaran.'); return }
    if (!(Number(amount) > 0)) { setFormError('Nominal harus lebih dari 0.'); return }
    if (Number(taxAmount) < 0) { setFormError('Pajak tidak boleh negatif.'); return }
    if (description.trim().length < 3) { setFormError('Deskripsi minimal 3 karakter.'); return }
    create.mutate()
  }

  const onSubmitApproval = async (row: ExpenseRow) => {
    const okToGo = await confirm({
      title: 'Ajukan Approval',
      message: `Ajukan expense ${row.code} (${formatRupiah(row.amount)}) untuk approval?`,
      confirmLabel: 'Ya, ajukan',
    })
    if (okToGo) submitApproval.mutate(row.id)
  }

  const onPost = async (row: ExpenseRow) => {
    const okToGo = await confirm({
      title: 'Posting Expense',
      message: `Posting expense ${row.code}? Jurnal Dr ${row.categoryAccount?.name ?? ''} / Cr ${row.paymentAccount?.name ?? ''} sebesar ${formatRupiah(row.amount)} akan dibuat.`,
      confirmLabel: 'Ya, posting',
    })
    if (okToGo) post.mutate(row.id)
  }

  const exportList = () => {
    if (!data) return
    exportCsv('expenses', ['Kode', 'Tanggal', 'Kategori', 'Akun Bayar', 'Nominal', 'Pajak', 'Status', 'Deskripsi'],
      data.items.map((e) => [e.code, e.expenseDate.slice(0, 10), e.categoryAccount?.name ?? '', e.paymentAccount?.name ?? '', e.amount, e.taxAmount, statusLabel(e.status), e.description]))
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Expenses"
        description="Pencatatan biaya operasional dengan alur approval dan posting jurnal"
        action={(
          <Button
            variant={showForm ? 'outline' : 'primary'}
            onClick={() => { setShowForm((s) => !s); setFormError(null) }}
          >
            {showForm ? 'Tutup Form' : (<><Plus className="h-4 w-4" /> Expense Baru</>)}
          </Button>
        )}
      />

      {showForm && (
        <Card>
          <CardHeader title="Buat Expense" subtitle="Expense dibuat berstatus Draft — ajukan approval dari daftar di bawah" />
          <form className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2" onSubmit={submitCreate}>
            <Field label="Tanggal *">
              <Input type="date" value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} required />
            </Field>
            <Field label="Kategori Beban *">
              <Select value={categoryAccountId} onChange={(e) => setCategoryAccountId(e.target.value)} required>
                <option value="">— Pilih akun beban —</option>
                {expenseAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
              </Select>
            </Field>
            <Field label="Akun Pembayaran *">
              <Select value={paymentAccountId} onChange={(e) => setPaymentAccountId(e.target.value)} required>
                <option value="">— Pilih kas/bank —</option>
                {(master?.paymentAccounts ?? []).map((p) => (
                  <option key={p.id} value={p.accountId}>{p.code} — {p.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Nominal (Rp) *">
              <Input type="number" min="0" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </Field>
            <Field label="Pajak (Rp)">
              <Input type="number" min="0" step="any" value={taxAmount} onChange={(e) => setTaxAmount(e.target.value)} />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Deskripsi *">
                <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Keterangan biaya..." required />
              </Field>
            </div>
            {formError && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:col-span-2 dark:bg-rose-950 dark:text-rose-300">{formError}</p>}
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => { setShowForm(false); setFormError(null) }}>Batal</Button>
              <Button type="submit" loading={create.isPending}>Simpan Expense</Button>
            </div>
          </form>
        </Card>
      )}

      <Card>
        <Toolbar>
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }} className="w-48">
            <option value="">Semua status</option>
            {STATUS_OPTIONS.map((v) => <option key={v} value={v}>{statusLabel(v)}</option>)}
          </Select>
          <Button variant="outline" size="sm" onClick={exportList} disabled={!data || data.items.length === 0}>
            <FileDown className="h-3.5 w-3.5" /> CSV
          </Button>
        </Toolbar>

        {isLoading && (
          <Table>
            <THead>
              <TR>
                <TH>Kode</TH><TH>Tanggal</TH><TH>Kategori</TH><TH>Akun Bayar</TH>
                <TH className="text-right">Nominal</TH><TH className="text-right">Pajak</TH>
                <TH>Status</TH><TH>Dibuat Oleh</TH><TH />
              </TR>
            </THead>
            <TableSkeleton rows={6} cols={9} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? <EmptyState title="Belum ada expense" description="Catat biaya operasional pertama untuk memulai." />
          : (
            <>
              <Table>
                <THead>
                  <TR>
                    <TH>Kode</TH><TH>Tanggal</TH><TH>Kategori</TH><TH>Akun Bayar</TH>
                    <TH className="text-right">Nominal</TH><TH className="text-right">Pajak</TH>
                    <TH>Status</TH><TH>Dibuat Oleh</TH><TH />
                  </TR>
                </THead>
                <TBody>
                  {data.items.map((e) => (
                    <TR key={e.id}>
                      <TD className="font-medium text-slate-900 dark:text-slate-100">{e.code}</TD>
                      <TD>{formatDate(e.expenseDate)}</TD>
                      <TD>{e.categoryAccount ? `${e.categoryAccount.code} — ${e.categoryAccount.name}` : '—'}</TD>
                      <TD>{e.paymentAccount ? `${e.paymentAccount.code} — ${e.paymentAccount.name}` : '—'}</TD>
                      <TD className="text-right tabular-nums">{formatRupiah(e.amount)}</TD>
                      <TD className="text-right tabular-nums">{formatRupiah(e.taxAmount)}</TD>
                      <TD><Badge status={e.status}>{statusLabel(e.status)}</Badge></TD>
                      <TD>{e.creatorName ?? '—'}</TD>
                      <TD className="text-right">
                        <div className="flex justify-end gap-2">
                          {e.status === 'DRAFT' && can('finance.journal.create') && (
                            <Button variant="outline" size="sm" loading={submitApproval.isPending && submitApproval.variables === e.id} onClick={() => onSubmitApproval(e)}>
                              <Send className="h-3.5 w-3.5" /> Ajukan Approval
                            </Button>
                          )}
                          {e.status === 'APPROVED' && can('finance.journal.post') && (
                            <Button variant="primary" size="sm" loading={post.isPending && post.variables === e.id} onClick={() => onPost(e)}>
                              <CheckCircle2 className="h-3.5 w-3.5" /> Posting
                            </Button>
                          )}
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
