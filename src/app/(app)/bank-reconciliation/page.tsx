'use client'

import { Fragment, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useCan } from '@/lib/session'
import { formatRupiah, formatNumber, formatDate, formatDateTime, cn } from '@/lib/utils'
import {
  Button, Card, CardHeader, PageHeader, ErrorState, EmptyState,
  Table, THead, TH, TBody, TR, TD, Badge,
  Input, Select, Textarea, Field, TableSkeleton,
} from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { CheckCircle2, ChevronDown, FilePlus2, XCircle } from 'lucide-react'

// ── Shapes (GET /bank-reconciliation) ──
interface ReconLine {
  id: string
  date: string
  description: string
  amount: string // signed: + masuk, − keluar
  matched: boolean
  matchedJournalLineId: string | null
}
interface ReconItem {
  id: string
  paymentAccountId: string
  statementDate: string
  openingBalance: string
  closingBalance: string
  status: string // DRAFT | RECONCILED
  createdAt: string
  closedAt: string | null
  paymentAccount: { code: string; name: string; type: string }
  lines: ReconLine[]
}
interface GlCandidate {
  id: string
  date: string
  code: string
  description: string
  net: string
}
interface ReconListData {
  items: ReconItem[]
  glCandidates: Record<string, GlCandidate[]>
}
interface MasterData {
  paymentAccounts: { id: string; code: string; name: string; type: string }[]
}
interface NewReconInput {
  paymentAccountId: string
  statementDate: string
  closingBalance: number
  lines: { date: string; description: string; amount: number }[]
}

const EPSILON = 0.005

const STATEMENT_PLACEHOLDER = [
  '2026-11-01;Transfer masuk dari PT Maju Jaya;15000000',
  '2026-11-05;Biaya administrasi bank;-350000',
  '2026-11-20;Pembayaran invoice SUP-0012;-7850000',
].join('\n')

interface ParsedLine { date: string; description: string; amount: number }

/** Parse impor koran: satu baris = `YYYY-MM-DD;deskripsi;amount` (amount signed). */
function parseStatement(text: string): { lines: ParsedLine[]; invalid: number } {
  const lines: ParsedLine[] = []
  let invalid = 0
  for (const raw of text.split('\n')) {
    const row = raw.trim()
    if (!row) continue
    const parts = row.split(';')
    if (parts.length < 3) { invalid++; continue }
    const date = parts[0].trim()
    const description = parts.slice(1, -1).join(';').trim()
    const amount = Number(parts[parts.length - 1].trim().replace(/\s/g, '').replace(',', '.'))
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !description || !Number.isFinite(amount)) { invalid++; continue }
    lines.push({ date, description, amount })
  }
  return { lines, invalid }
}

/** Nominal koran signed: + masuk (hijau) / − keluar (merah). */
function SignedAmount({ value }: { value: string }) {
  const n = Number(value)
  const positive = n >= 0
  return (
    <span className={cn('tabular-nums', positive ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400')}>
      {positive ? '+' : '−'}Rp {formatNumber(Math.abs(n))}
    </span>
  )
}

/** RECONCILED tidak ada di STATUS_STYLES — pakai gaya emerald yang sudah ada. */
function ReconStatusBadge({ status }: { status: string }) {
  return <Badge status={status === 'RECONCILED' ? 'ACTIVE' : 'DRAFT'}>{status === 'RECONCILED' ? 'Rekonsiliasi' : 'Menunggu'}</Badge>
}

export default function BankReconciliationPage() {
  const can = useCan()
  const [showForm, setShowForm] = useState(false)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['bank-recon'],
    queryFn: () => api<ReconListData>('/bank-reconciliation'),
  })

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
        title="Bank Reconciliation"
        description="Padankan mutasi rekening koran dengan jurnal kas/bank lalu tutup sesi rekonsiliasi"
        action={can('finance.view') && (
          <Button onClick={() => setShowForm((v) => !v)}>
            <FilePlus2 className="h-4 w-4" /> Rekonsiliasi Baru
          </Button>
        )}
      />

      {showForm && can('finance.view') && <NewReconForm onClose={() => setShowForm(false)} />}

      <Card>
        {isLoading && (
          <Table>
            <THead>
              <TR><TH>Tanggal Koran</TH><TH>Akun</TH><TH className="text-right">Saldo Koran</TH><TH>Status</TH><TH /></TR>
            </THead>
            <TableSkeleton rows={5} cols={5} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? <EmptyState title="Belum ada sesi rekonsiliasi" description="Impor rekening koran untuk mulai memadankan mutasi dengan jurnal kas/bank." />
          : (
            <Table>
              <THead>
                <TR><TH>Tanggal Koran</TH><TH>Akun</TH><TH className="text-right">Saldo Koran</TH><TH>Status</TH><TH /></TR>
              </THead>
              <TBody>
                {data.items.map((r) => {
                  const open = expanded.has(r.id)
                  return (
                    <Fragment key={r.id}>
                      <TR>
                        <TD className="font-medium text-slate-900 dark:text-slate-100">{formatDate(r.statementDate)}</TD>
                        <TD>
                          {r.paymentAccount.name}
                          <span className="ml-1.5 text-xs text-slate-400">{r.paymentAccount.code}</span>
                        </TD>
                        <TD className="text-right tabular-nums">{formatRupiah(r.closingBalance)}</TD>
                        <TD><ReconStatusBadge status={r.status} /></TD>
                        <TD className="w-10 text-right">
                          <Button variant="ghost" size="icon" aria-label={open ? 'Tutup detail' : 'Buka detail'} onClick={() => toggleExpand(r.id)}>
                            <ChevronDown className={cn('h-4 w-4 text-slate-400 transition-transform', open && 'rotate-180')} />
                          </Button>
                        </TD>
                      </TR>
                      {open && (
                        <TR className="hover:bg-transparent">
                          <TD colSpan={5} className="bg-slate-50/70 p-0 dark:bg-slate-800/40">
                            <ReconDetail recon={r} candidates={data.glCandidates[r.id] ?? []} />
                          </TD>
                        </TR>
                      )}
                    </Fragment>
                  )
                })}
              </TBody>
            </Table>
          ))}
      </Card>
    </div>
  )
}

// ── Panel detail satu sesi: baris koran + tutup rekonsiliasi ──
function ReconDetail({ recon, candidates }: { recon: ReconItem; candidates: GlCandidate[] }) {
  const can = useCan()
  const qc = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const [pickerLineId, setPickerLineId] = useState<string | null>(null)

  const matchedCount = recon.lines.filter((l) => l.matched).length

  const closeMutation = useMutation({
    mutationFn: (reconId: string) =>
      api<{ id: string }>('/bank-reconciliation', { method: 'PATCH', body: JSON.stringify({ reconId }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bank-recon'] })
      toast.success('Rekonsiliasi ditutup', `Saldo GL dan saldo koran ${recon.paymentAccount.name} cocok`)
    },
    onError: (e) => toast.error('Gagal menutup rekonsiliasi', e.message),
  })

  const startClose = async () => {
    const answer = await confirm({
      title: `Tutup rekonsiliasi ${recon.paymentAccount.name}?`,
      message: 'Selisih antara saldo GL dan saldo koran akan divalidasi saat menutup. Pastikan semua baris koran sudah dipadankan.',
      confirmLabel: 'Tutup Rekonsiliasi',
    })
    if (answer === null) return
    closeMutation.mutate(recon.id)
  }

  return (
    <div>
      <Table>
        <THead>
          <TR><TH>Tanggal</TH><TH>Deskripsi</TH><TH className="text-right">Jumlah</TH><TH>Cocok</TH><TH className="w-28" /></TR>
        </THead>
        <TBody>
          {recon.lines.map((line) => {
            const pickerOpen = pickerLineId === line.id
            return (
              <Fragment key={line.id}>
                <TR>
                  <TD>{formatDate(line.date)}</TD>
                  <TD>{line.description}</TD>
                  <TD className="text-right"><SignedAmount value={line.amount} /></TD>
                  <TD>
                    {line.matched ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Ya
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
                        <XCircle className="h-3.5 w-3.5" /> Belum
                      </span>
                    )}
                  </TD>
                  <TD className="text-right">
                    {!line.matched && recon.status === 'DRAFT' && (
                      <Button variant="outline" size="sm" onClick={() => setPickerLineId(pickerOpen ? null : line.id)}>
                        {pickerOpen ? 'Batal' : 'Padankan'}
                      </Button>
                    )}
                  </TD>
                </TR>
                {pickerOpen && (
                  <TR className="hover:bg-transparent">
                    <TD colSpan={5} className="bg-white px-4 py-2 dark:bg-slate-900">
                      <MatchPicker
                        reconId={recon.id}
                        lineId={line.id}
                        amount={line.amount}
                        candidates={candidates}
                        onDone={() => setPickerLineId(null)}
                      />
                    </TD>
                  </TR>
                )}
              </Fragment>
            )
          })}
        </TBody>
      </Table>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 dark:border-slate-800">
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Dipadankan{' '}
          <span className={cn('font-semibold', matchedCount === recon.lines.length ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-700 dark:text-slate-300')}>
            {matchedCount}/{recon.lines.length}
          </span>{' '}
          baris koran
          {recon.status === 'RECONCILED' && recon.closedAt && <> · Ditutup {formatDateTime(recon.closedAt)}</>}
        </p>
        {recon.status === 'DRAFT' && can('finance.journal.post') && (
          <Button size="sm" loading={closeMutation.isPending} onClick={startClose}>
            Tutup Rekonsiliasi
          </Button>
        )}
      </div>
    </div>
  )
}

// ── Picker inline: kandidat baris GL bernominal sama ──
function MatchPicker({ reconId, lineId, amount, candidates, onDone }: {
  reconId: string
  lineId: string
  amount: string
  candidates: GlCandidate[]
  onDone: () => void
}) {
  const qc = useQueryClient()
  const toast = useToast()
  const [journalLineId, setJournalLineId] = useState('')

  const matching = useMemo(
    () => candidates.filter((c) => Math.abs(Number(c.net) - Number(amount)) < EPSILON),
    [candidates, amount],
  )

  const mutation = useMutation({
    mutationFn: (input: { lineId: string; journalLineId: string }) =>
      api<{ id: string }>('/bank-reconciliation', { method: 'PUT', body: JSON.stringify({ reconId, ...input }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bank-recon'] })
      toast.success('Baris dipadankan', 'Baris koran berhasil dipadankan dengan jurnal kas/bank')
      onDone()
    },
    onError: (e) => toast.error('Gagal memadankan', e.message),
  })

  if (matching.length === 0) {
    return <p className="py-1 text-sm text-slate-500 dark:text-slate-400">Tidak ada baris GL bernominal sama.</p>
  }

  const selected = journalLineId || matching[0].id
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={selected} onChange={(e) => setJournalLineId(e.target.value)} className="max-w-xl flex-1">
        {matching.map((c) => (
          <option key={c.id} value={c.id}>
            {formatDate(c.date)} · {c.code} · {c.description} · Rp {formatNumber(c.net)}
          </option>
        ))}
      </Select>
      <Button size="sm" loading={mutation.isPending} onClick={() => mutation.mutate({ lineId, journalLineId: selected })}>
        Padankan
      </Button>
    </div>
  )
}

// ── Form rekonsiliasi baru (impor koran multiline) ──
function NewReconForm({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [accountId, setAccountId] = useState('')
  const [statementDate, setStatementDate] = useState('')
  const [closingBalance, setClosingBalance] = useState('')
  const [statementText, setStatementText] = useState('')

  const { data: master } = useQuery({ queryKey: ['master'], queryFn: () => api<MasterData>('/master') })

  const parsed = useMemo(() => parseStatement(statementText), [statementText])
  const parsedTotal = parsed.lines.reduce((a, l) => a + l.amount, 0)
  const closing = Number(closingBalance)
  const valid = accountId !== '' && statementDate !== '' && closingBalance.trim() !== '' && Number.isFinite(closing) && parsed.lines.length > 0

  const mutation = useMutation({
    mutationFn: (input: NewReconInput) =>
      api<{ id: string }>('/bank-reconciliation', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bank-recon'] })
      toast.success('Rekonsiliasi dibuat', `${parsed.lines.length} baris koran ditambahkan`)
      setAccountId('')
      setStatementDate('')
      setClosingBalance('')
      setStatementText('')
      onClose()
    },
    onError: (e) => toast.error('Gagal membuat rekonsiliasi', e.message),
  })

  const submit = () => {
    mutation.mutate({
      paymentAccountId: accountId,
      statementDate,
      closingBalance: closing,
      lines: parsed.lines.map((l) => ({ date: l.date, description: l.description, amount: l.amount })),
    })
  }

  return (
    <Card>
      <CardHeader
        title="Rekonsiliasi Baru"
        subtitle="Impor mutasi rekening koran untuk dipadankan dengan jurnal kas/bank"
        action={<Button variant="ghost" size="sm" onClick={onClose}>Tutup</Button>}
      />
      <div className="space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Akun Kas / Bank">
            <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Pilih akun</option>
              {(master?.paymentAccounts ?? []).map((a) => (
                <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Tanggal Koran">
            <Input type="date" value={statementDate} onChange={(e) => setStatementDate(e.target.value)} />
          </Field>
          <Field label="Saldo Koran (Akhir)">
            <Input type="number" step="0.01" value={closingBalance} onChange={(e) => setClosingBalance(e.target.value)} placeholder="0" />
          </Field>
        </div>

        <Field label="Impor Koran — satu baris: YYYY-MM-DD;deskripsi;amount">
          <Textarea
            rows={6}
            value={statementText}
            onChange={(e) => setStatementText(e.target.value)}
            placeholder={STATEMENT_PLACEHOLDER}
            className="font-mono text-xs"
          />
        </Field>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
          <div className="text-sm text-slate-500 dark:text-slate-400">
            {statementText.trim() === '' ? (
              'Tempel baris koran untuk melihat pratinjau.'
            ) : (
              <>
                <span className="font-medium text-slate-700 dark:text-slate-300">{parsed.lines.length} baris</span>
                <span className="mx-2">·</span>
                Total mutasi <span className="font-medium tabular-nums">{formatRupiah(parsedTotal)}</span>
                {parsed.invalid > 0 && (
                  <span className="ml-2 text-amber-600 dark:text-amber-400">({parsed.invalid} baris tidak valid dilewati)</span>
                )}
              </>
            )}
          </div>
          <Button disabled={!valid} loading={mutation.isPending} onClick={submit}>
            Buat Rekonsiliasi
          </Button>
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
