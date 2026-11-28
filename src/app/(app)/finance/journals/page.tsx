'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, qs, type Pagination } from '@/lib/api'
import { useCan } from '@/lib/session'
import { formatRupiah, formatDate, cn } from '@/lib/utils'
import { Button, Card, CardHeader, PageHeader, ErrorState, EmptyState, Toolbar, Skeleton, Table, THead, TH, TBody, TR, TD, Badge, Input, Select, Label } from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { ChevronDown, FilePlus2, RotateCcw, Trash2, CheckCircle2, XCircle } from 'lucide-react'

interface JournalLine {
  id: string; debit: string; credit: string; memo?: string | null
  account: { code: string; name: string }
}
interface JournalEntry {
  id: string; code: string; entryDate: string; status: string; description: string; sourceType: string
  lines: JournalLine[]
}
interface MasterAccount { id: string; code: string; name: string }

const SOURCE_TYPE_LABEL: Record<string, string> = {
  MANUAL: 'Manual', SALES_INVOICE: 'Invoice Penjualan', PURCHASE_INVOICE: 'Invoice Pembelian',
  SALES_PAYMENT: 'Pelunasan Penjualan', PURCHASE_PAYMENT: 'Pelunasan Pembelian', REVERSAL: 'Reversal',
}
const STATUS_LABEL: Record<string, string> = { POSTED: 'Terposting', REVERSED: 'Dibalik', DRAFT: 'Draft' }

const EPSILON = 0.005

export default function FinanceJournalsPage() {
  const [page, setPage] = useState(1)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [showForm, setShowForm] = useState(false)
  const toast = useToast()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['finance-journals', page, from, to],
    queryFn: () => api<{ items: JournalEntry[]; pagination: Pagination }>(`/finance/journals${qs({ page, pageSize: 10, from: from || undefined, to: to || undefined })}`),
  })

  const totalPages = data ? Math.max(1, Math.ceil(data.pagination.total / data.pagination.pageSize)) : 1

  const toggleExpand = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Jurnal Umum"
        description="Browse jurnal terposting, input manual, dan reversal"
        action={
          <Button onClick={() => setShowForm((v) => !v)}>
            <FilePlus2 className="h-4 w-4" /> Jurnal Manual
          </Button>
        }
      />

      <ManualEntryForm show={showForm} onClose={() => setShowForm(false)} onSuccess={(code) => toast.success('Jurnal terposting', code)} />

      <Card>
        <Toolbar>
          <div>
            <Label>Dari</Label>
            <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1) }} className="w-40" />
          </div>
          <div>
            <Label>Sampai</Label>
            <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1) }} className="w-40" />
          </div>
        </Toolbar>

        {isLoading && (
          <div className="space-y-3 p-4">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-16 w-full" />)}
          </div>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? <EmptyState title="Belum ada jurnal" description="Belum ada jurnal pada rentang tanggal ini." />
          : (
            <>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.items.map((j) => (
                  <JournalCard
                    key={j.id}
                    journal={j}
                    open={expanded.has(j.id)}
                    onToggle={() => toggleExpand(j.id)}
                    onReversed={(code) => toast.success('Reversal dibuat', `Jurnal balik ${code} berhasil dibuat`)}
                  />
                ))}
              </div>
              <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm dark:border-slate-800">
                <p className="text-slate-500 dark:text-slate-400">Total {data.pagination.total} jurnal</p>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Sebelumnya</Button>
                  <span className="text-slate-500">Hal. {page}/{totalPages}</span>
                  <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Berikutnya</Button>
                </div>
              </div>
            </>
          ))}
      </Card>
    </div>
  )
}

// ── Single journal (expandable card) ──
function JournalCard({ journal, open, onToggle, onReversed }: { journal: JournalEntry; open: boolean; onToggle: () => void; onReversed: (code: string) => void }) {
  const sumDebit = journal.lines.reduce((a, l) => a + Number(l.debit), 0)
  const sumCredit = journal.lines.reduce((a, l) => a + Number(l.credit), 0)
  const balanced = Math.abs(sumDebit - sumCredit) < EPSILON

  return (
    <div>
      <button type="button" onClick={onToggle} className="flex w-full flex-wrap items-center justify-between gap-3 p-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-slate-900 dark:text-slate-100">{journal.code}</span>
            <Badge status={journal.status}>{STATUS_LABEL[journal.status] ?? journal.status}</Badge>
            <Badge>{SOURCE_TYPE_LABEL[journal.sourceType] ?? journal.sourceType}</Badge>
          </div>
          <p className="mt-1 truncate text-sm text-slate-500 dark:text-slate-400">{journal.description}</p>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span className="text-slate-500 dark:text-slate-400">{formatDate(journal.entryDate)}</span>
          <ChevronDown className={cn('h-4 w-4 text-slate-400 transition-transform', open && 'rotate-180')} />
        </div>
      </button>

      {open && (
        <div className="border-t border-slate-100 dark:border-slate-800">
          <Table>
            <THead><TR><TH>Akun</TH><TH>Memo</TH><TH className="text-right">Debit</TH><TH className="text-right">Kredit</TH></TR></THead>
            <TBody>
              {journal.lines.map((l) => (
                <TR key={l.id}>
                  <TD>
                    <span className="font-medium text-slate-900 dark:text-slate-100">{l.account.code}</span> — {l.account.name}
                  </TD>
                  <TD className="text-slate-500 dark:text-slate-400">{l.memo ?? '—'}</TD>
                  <TD className="text-right tabular-nums">{Number(l.debit) === 0 ? '—' : formatRupiah(l.debit)}</TD>
                  <TD className="text-right tabular-nums">{Number(l.credit) === 0 ? '—' : formatRupiah(l.credit)}</TD>
                </TR>
              ))}
              <TR className="bg-slate-50 dark:bg-slate-800/50">
                <TD colSpan={2} className="font-semibold">
                  Σ Debit {formatRupiah(sumDebit)} · Σ Kredit {formatRupiah(sumCredit)}
                </TD>
                <TD className="text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">{formatRupiah(sumDebit)}</TD>
                <TD className="text-right">
                  {balanced ? (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Seimbang
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 dark:text-rose-400">
                      <XCircle className="h-3.5 w-3.5" /> Selisih
                    </span>
                  )}
                </TD>
              </TR>
            </TBody>
          </Table>
          {journal.status === 'POSTED' && <ReverseSection entryId={journal.id} code={journal.code} onReversed={onReversed} />}
        </div>
      )}
    </div>
  )
}

// ── Reversal (via dialog konfirmasi dengan alasan wajib) ──
function ReverseSection({ entryId, code, onReversed }: { entryId: string; code: string; onReversed: (code: string) => void }) {
  const can = useCan()
  const qc = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()

  const mutation = useMutation({
    mutationFn: (input: { entryId: string; reason: string }) =>
      api<{ id: string; code: string }>('/finance/journals', { method: 'PUT', body: JSON.stringify(input) }),
    onSuccess: (reversal) => {
      qc.invalidateQueries({ queryKey: ['finance-journals'] })
      onReversed(reversal.code)
    },
    onError: (e) => toast.error('Gagal membuat reversal', e.message),
  })

  const start = async () => {
    const reason = await confirm({
      title: `Buat jurnal balik (reversal) untuk ${code}?`,
      message: 'Saldo jurnal akan dibatalkan dengan entri kebalikan.',
      confirmLabel: 'Kirim Reversal',
      requireText: { label: 'Alasan reversal (min 3 karakter)', placeholder: 'Contoh: Salah posting akun biaya' },
    })
    if (reason === null) return
    mutation.mutate({ entryId, reason })
  }

  if (!can('finance.journal.reverse')) return null

  return (
    <div className="px-4 py-3">
      <Button variant="outline" size="sm" loading={mutation.isPending} onClick={start}>
        <RotateCcw className="h-3.5 w-3.5" /> Reverse
      </Button>
    </div>
  )
}

// ── Manual entry form ──
interface FormLine { accountId: string; debit: string; credit: string }

function ManualEntryForm({ show, onClose, onSuccess }: { show: boolean; onClose: () => void; onSuccess: (code: string) => void }) {
  const can = useCan()
  const [description, setDescription] = useState('')
  const [lines, setLines] = useState<FormLine[]>([
    { accountId: '', debit: '', credit: '' },
    { accountId: '', debit: '', credit: '' },
  ])

  const { data: master, isLoading: accountsLoading } = useQuery({
    queryKey: ['master-accounts'],
    queryFn: () => api<{ accounts: MasterAccount[] }>('/master'),
    enabled: show,
  })
  const accounts = master?.accounts ?? []

  const sumDebit = lines.reduce((a, l) => a + (Number(l.debit) || 0), 0)
  const sumCredit = lines.reduce((a, l) => a + (Number(l.credit) || 0), 0)
  const balanced = Math.abs(sumDebit - sumCredit) < EPSILON
  const valid =
    description.trim().length >= 3 &&
    lines.length >= 2 &&
    lines.every((l) => l.accountId !== '') &&
    balanced &&
    sumDebit > 0

  const mutation = useMutation({
    mutationFn: (input: { description: string; lines: { accountId: string; debit: number; credit: number; memo: null }[] }) =>
      api<{ id: string; code: string }>('/finance/journals', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (entry) => {
      setDescription('')
      setLines([{ accountId: '', debit: '', credit: '' }, { accountId: '', debit: '', credit: '' }])
      onClose()
      onSuccess(entry.code)
    },
  })

  if (!show || !can('finance.journal.post')) return null

  const setLine = (idx: number, patch: Partial<FormLine>) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)))
  }

  const submit = () => {
    mutation.mutate({
      description: description.trim(),
      lines: lines.map((l) => ({ accountId: l.accountId, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, memo: null })),
    })
  }

  return (
    <Card>
      <CardHeader title="Jurnal Manual" subtitle="Entri debet-kredit ganda; total debit harus sama dengan total kredit" action={<Button variant="ghost" size="sm" onClick={onClose}>Tutup</Button>} />
      <div className="space-y-4 p-5">
        <div>
          <Label>Deskripsi</Label>
          <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Contoh: Penyesuaian selisih kas kecil" className="max-w-xl" />
        </div>

        <div className="space-y-2">
          <Label>Baris Jurnal</Label>
          {lines.map((l, idx) => (
            <div key={idx} className="flex flex-wrap items-center gap-2">
              <Select
                value={l.accountId}
                onChange={(e) => setLine(idx, { accountId: e.target.value })}
                className="min-w-56 flex-1"
              >
                <option value="">{accountsLoading ? 'Memuat akun...' : 'Pilih akun'}</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
                ))}
              </Select>
              <Input
                type="number" min="0" step="0.01"
                value={l.debit}
                onChange={(e) => setLine(idx, { debit: e.target.value, credit: e.target.value === '' ? l.credit : '0' })}
                placeholder="Debit"
                className="w-36"
              />
              <Input
                type="number" min="0" step="0.01"
                value={l.credit}
                onChange={(e) => setLine(idx, { credit: e.target.value, debit: e.target.value === '' ? l.debit : '0' })}
                placeholder="Kredit"
                className="w-36"
              />
              <Button
                variant="ghost" size="icon" aria-label="Hapus baris"
                onClick={() => setLines((prev) => (prev.length > 2 ? prev.filter((_, i) => i !== idx) : prev))}
                disabled={lines.length <= 2}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={() => setLines((prev) => [...prev, { accountId: '', debit: '', credit: '' }])}>
            Tambah Baris
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
          <div className={cn(
            'text-sm font-medium',
            balanced && sumDebit > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400',
          )}>
            Σ Debit {formatRupiah(sumDebit)} · Σ Kredit {formatRupiah(sumCredit)}
            {balanced && sumDebit > 0 ? ' ✓ Seimbang' : ' ✗ Belum seimbang'}
          </div>
          <Button onClick={submit} disabled={!valid} loading={mutation.isPending}>Posting Jurnal</Button>
        </div>

        {mutation.error && (
          <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-600 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400">
            {mutation.error.message}
          </p>
        )}
      </div>
    </Card>
  )
}
