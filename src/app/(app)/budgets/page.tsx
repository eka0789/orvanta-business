'use client'

import { useState, type FormEvent } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, qs } from '@/lib/api'
import { formatRupiah, cn } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { Button, Card, CardHeader, PageHeader, ErrorState, EmptyState, Field, Input, Select, Table, THead, TH, TBody, TR, TD, Badge, TableSkeleton } from '@/components/ui'
import { useToast } from '@/components/toast'
import { Plus } from 'lucide-react'

interface BudgetRow {
  accountId: string; accountCode: string; accountName: string
  budget: string; actual: string; variance: string
}

interface AccountOption { id: string; code: string; name: string; type: string }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'] as const
const CURRENT_YEAR = new Date().getFullYear()
const YEAR_OPTIONS = [CURRENT_YEAR - 1, CURRENT_YEAR, CURRENT_YEAR + 1]

export default function BudgetsPage() {
  const qc = useQueryClient()
  const can = useCan()
  const toast = useToast()

  const [year, setYear] = useState(CURRENT_YEAR)
  const [showForm, setShowForm] = useState(false)
  const [accountId, setAccountId] = useState('')
  const [formYear, setFormYear] = useState(String(CURRENT_YEAR))
  const [month, setMonth] = useState('')
  const [amount, setAmount] = useState('')
  const [formError, setFormError] = useState<string | null>(null)

  const { data: master } = useQuery({
    queryKey: ['master'],
    queryFn: () => api<{ accounts: AccountOption[] }>('/master'),
  })
  const expenseAccounts = (master?.accounts ?? []).filter((a) => a.type === 'EXPENSE')

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['budgets', year],
    queryFn: () => api<{ year: number; items: BudgetRow[] }>(`/budgets${qs({ year })}`),
  })

  const upsert = useMutation({
    mutationFn: () => api('/budgets', {
      method: 'POST',
      body: JSON.stringify({
        year: Number(formYear),
        month: month ? Number(month) : null,
        accountId,
        amount: Number(amount) || 0,
      }),
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['budgets'] })
      setShowForm(false)
      setAccountId('')
      setMonth('')
      setAmount('')
      toast.success('Budget disimpan', 'Anggaran berhasil diatur.')
    },
    onError: (e) => toast.error('Gagal', e.message),
  })

  const submitCreate = (e: FormEvent) => {
    e.preventDefault()
    setFormError(null)
    if (!accountId) { setFormError('Pilih akun beban.'); return }
    if (!(Number(amount) > 0)) { setFormError('Nominal budget harus lebih dari 0.'); return }
    upsert.mutate()
  }

  const totalBudget = (data?.items ?? []).reduce((a, r) => a + (Number(r.budget) || 0), 0)
  const totalActual = (data?.items ?? []).reduce((a, r) => a + (Number(r.actual) || 0), 0)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Budget vs Actual"
        description="Anggaran per akun beban dibanding realisasi jurnal dalam tahun berjalan"
        action={can('finance.journal.create') && (
          <Button variant={showForm ? 'outline' : 'primary'} onClick={() => { setShowForm((s) => !s); setFormError(null) }}>
            {showForm ? 'Tutup Form' : (<><Plus className="h-4 w-4" /> Set Budget</>)}
          </Button>
        )}
      />

      {showForm && (
        <Card>
          <CardHeader title="Set Budget" subtitle="Bulan kosong = budget tahunan; menyimpan ulang akun+tahun+bulan yang sama akan menimpa nilai" />
          <form className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-4" onSubmit={submitCreate}>
            <Field label="Akun Beban *">
              <Select value={accountId} onChange={(e) => setAccountId(e.target.value)} required>
                <option value="">— Pilih akun —</option>
                {expenseAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
              </Select>
            </Field>
            <Field label="Tahun *">
              <Select value={formYear} onChange={(e) => setFormYear(e.target.value)} required>
                {YEAR_OPTIONS.map((y) => <option key={y} value={y}>{y}</option>)}
              </Select>
            </Field>
            <Field label="Bulan (opsional)">
              <Select value={month} onChange={(e) => setMonth(e.target.value)}>
                <option value="">Tahunan</option>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </Select>
            </Field>
            <Field label="Nominal (Rp) *">
              <Input type="number" min="0" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </Field>
            {formError && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:col-span-4 dark:bg-rose-950 dark:text-rose-300">{formError}</p>}
            <div className="flex justify-end gap-2 sm:col-span-4">
              <Button type="button" variant="outline" onClick={() => { setShowForm(false); setFormError(null) }}>Batal</Button>
              <Button type="submit" loading={upsert.isPending}>Simpan Budget</Button>
            </div>
          </form>
        </Card>
      )}

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-4 dark:border-slate-800">
          <Select value={year} onChange={(e) => setYear(Number(e.target.value))} className="w-32">
            {YEAR_OPTIONS.map((y) => <option key={y} value={y}>{y}</option>)}
          </Select>
          {(data?.items.length ?? 0) > 0 && (
            <p className="ml-auto text-sm text-slate-500 dark:text-slate-400">
              Total: <span className="font-medium text-slate-700 dark:text-slate-300">{formatRupiah(totalActual)}</span>
              {' '}/ {formatRupiah(totalBudget)}
            </p>
          )}
        </div>

        {isLoading && (
          <Table>
            <THead>
              <TR><TH>Akun</TH><TH className="text-right">Budget</TH><TH className="text-right">Actual</TH><TH className="text-right">Variance</TH><TH className="w-56">Terealisasi</TH></TR>
            </THead>
            <TableSkeleton rows={6} cols={5} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? <EmptyState title={`Belum ada data budget ${year}`} description="Atur budget untuk akun beban, atau realisasi akan muncul setelah ada jurnal expense." />
          : (
            <Table>
              <THead>
                <TR><TH>Akun</TH><TH className="text-right">Budget</TH><TH className="text-right">Actual</TH><TH className="text-right">Variance</TH><TH className="w-56">Terealisasi</TH></TR>
              </THead>
              <TBody>
                {data.items.map((r) => {
                  const budget = Number(r.budget) || 0
                  const actual = Number(r.actual) || 0
                  const variance = Number(r.variance) || 0
                  const pct = budget > 0 ? Math.min(100, (actual / budget) * 100) : 0
                  const over = actual > budget
                  return (
                    <TR key={r.accountId}>
                      <TD className="font-medium text-slate-900 dark:text-slate-100">{r.accountCode} — {r.accountName}</TD>
                      <TD className="text-right tabular-nums">{budget > 0 ? formatRupiah(r.budget) : '—'}</TD>
                      <TD className="text-right tabular-nums">{formatRupiah(r.actual)}</TD>
                      <TD className="text-right">
                        {budget > 0 && (
                          <Badge status={over ? 'REJECTED' : 'APPROVED'}>
                            {over ? 'Over ' : 'Under '}{formatRupiah(Math.abs(variance))}
                          </Badge>
                        )}
                        {budget <= 0 && <span className="text-slate-400">—</span>}
                      </TD>
                      <TD>
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                            <div className={cn('h-full rounded-full', over ? 'bg-rose-500' : 'bg-emerald-500')} style={{ width: `${pct}%` }} />
                          </div>
                          <span className="w-12 text-right text-xs tabular-nums text-slate-500 dark:text-slate-400">
                            {budget > 0 ? `${Math.round(pct)}%` : '—'}
                          </span>
                        </div>
                      </TD>
                    </TR>
                  )
                })}
              </TBody>
            </Table>
          ))}
      </Card>
    </div>
  )
}
