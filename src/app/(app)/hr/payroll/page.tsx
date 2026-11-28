'use client'

import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarPlus, Lock, ReceiptText } from 'lucide-react'
import { api } from '@/lib/api'
import { formatRupiah, formatDateTime } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import {
  Button, Card, CardHeader, PageHeader, ErrorState, EmptyState, Input, Select,
  Table, THead, TH, TBody, TR, TD, Badge, statusLabel,
} from '@/components/ui'

// ── Bentuk data API ──
interface Payslip {
  id: string
  baseSalary: string
  allowances: string
  deductions: string
  net: string
  employee: { code: string; name: string; position: string | null }
}

interface PayrollPeriod {
  id: string
  year: number
  month: number
  status: string
  totalGross: string
  totalNet: string
  postedAt: string | null
  createdAt: string
  payslips: Payslip[]
}

interface PayrollList { items: PayrollPeriod[] }

interface MasterData {
  paymentAccounts: { id: string; code: string; name: string; type: string }[]
}

/** Respons PUT posting memuat journalEntryId (GET tidak menyertakannya). */
type PostedPeriod = PayrollPeriod & { journalEntryId?: string | null }

const MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
] as const

function periodLabel(year: number, month: number): string {
  return `Payroll ${year}-${String(month).padStart(2, '0')}`
}

export default function PayrollPage() {
  const can = useCan()
  const qc = useQueryClient()
  const toast = useToast()
  const now = new Date()

  const canManage = can('hr.manage')

  const [month, setMonth] = useState(now.getMonth() + 1)
  const [year, setYear] = useState(String(now.getFullYear()))

  // Referensi kode jurnal per periode — hanya tersedia dari respons PUT saat posting
  const [journalRefs, setJournalRefs] = useState<Record<string, string>>({})

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['payroll'],
    queryFn: () => api<PayrollList>('/hr/payroll'),
  })

  const { data: master } = useQuery({
    queryKey: ['master'],
    queryFn: () => api<MasterData>('/master'),
    enabled: canManage,
  })

  const generate = useMutation({
    mutationFn: (input: { year: number; month: number }) =>
      api<PayrollPeriod>('/hr/payroll', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (period, input) => {
      toast.success('Payroll dibuat', `${periodLabel(input.year, input.month)} · ${period.payslips?.length ?? 0} slip gaji`)
      void qc.invalidateQueries({ queryKey: ['payroll'] })
    },
    onError: (e) => toast.error('Gagal membuat payroll', e.message),
  })

  const submitGenerate = () => {
    const y = Number(year)
    if (!Number.isInteger(y) || y < 2000 || y > 2100) { toast.error('Tahun tidak valid', 'Isi tahun 2000–2100.'); return }
    generate.mutate({ year: y, month })
  }

  if (!can('hr.view')) return <ErrorState message="Anda tidak memiliki akses modul HR" />

  const periods = data?.items ?? []

  return (
    <div>
      <PageHeader title="Payroll" description="Periode payroll karyawan beserta slip gaji dan status posting jurnal" />

      {canManage && (
        <Card className="mb-6">
          <CardHeader title="Generate Payroll" subtitle="Membuat slip gaji seluruh karyawan aktif untuk satu periode (idempotent per bulan)" />
          <div className="flex flex-wrap items-end gap-3 p-5">
            <div className="w-44">
              <Select value={month} onChange={(e) => setMonth(Number(e.target.value))} aria-label="Bulan periode payroll">
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </Select>
            </div>
            <div className="w-28">
              <Input
                type="number"
                min={2000}
                max={2100}
                value={year}
                onChange={(e) => setYear(e.target.value)}
                aria-label="Tahun periode payroll"
              />
            </div>
            <Button loading={generate.isPending} onClick={submitGenerate}>
              <CalendarPlus className="h-4 w-4" /> Generate Payroll
            </Button>
          </div>
        </Card>
      )}

      {isLoading && (
        <div className="space-y-4">
          {Array.from({ length: 2 }).map((_, i) => (
            <Card key={i} className="animate-pulse p-5">
              <div className="h-4 w-48 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="mt-3 h-3 w-72 rounded bg-slate-100 dark:bg-slate-800/60" />
            </Card>
          ))}
        </div>
      )}
      {error && <ErrorState message={error.message} onRetry={refetch} />}
      {data && periods.length === 0 && (
        <Card>
          <EmptyState title="Belum ada periode payroll" description="Generate payroll untuk bulan berjalan untuk membuat slip gaji karyawan aktif." />
        </Card>
      )}

      {data && periods.length > 0 && (
        <div className="space-y-4">
          {periods.map((period) => (
            <Card key={period.id}>
              <CardHeader
                title={periodLabel(period.year, period.month)}
                subtitle={`${period.payslips.length} slip gaji · Dibuat ${formatDateTime(period.createdAt)}`}
                action={(
                  <div className="flex flex-col items-end gap-1">
                    <Badge status={period.status}>
                      {period.status === 'DRAFT' ? 'Menunggu Posting' : statusLabel(period.status)}
                    </Badge>
                    {period.postedAt && <span className="text-[11px] text-slate-400">Terposting {formatDateTime(period.postedAt)}</span>}
                  </div>
                )}
              />
              <div className="flex flex-wrap items-center gap-x-8 gap-y-2 border-b border-slate-100 px-5 py-3 text-sm dark:border-slate-800">
                <p className="text-slate-500 dark:text-slate-400">
                  Gross: <span className="font-medium tabular-nums text-slate-900 dark:text-slate-100">{formatRupiah(period.totalGross)}</span>
                </p>
                <p className="text-slate-500 dark:text-slate-400">
                  Net: <span className="font-medium tabular-nums text-slate-900 dark:text-slate-100">{formatRupiah(period.totalNet)}</span>
                </p>
                {period.status === 'POSTED' && journalRefs[period.id] && (
                  <p className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <ReceiptText className="h-3.5 w-3.5" /> Ref Jurnal: <span className="font-mono">{journalRefs[period.id]}</span>
                  </p>
                )}
              </div>

              {period.status === 'DRAFT' && canManage && (
                <PostSection
                  period={period}
                  paymentAccounts={master?.paymentAccounts ?? []}
                  onPosted={(journalEntryId) => {
                    if (journalEntryId) setJournalRefs((prev) => ({ ...prev, [period.id]: journalEntryId.slice(-8) }))
                    toast.success('Payroll terposting', `${periodLabel(period.year, period.month)} — jurnal gaji sudah dibuat`)
                    void qc.invalidateQueries({ queryKey: ['payroll'] })
                  }}
                />
              )}

              <Table>
                <THead>
                  <TR>
                    <TH>Karyawan</TH><TH>Jabatan</TH>
                    <TH className="text-right">Gaji Pokok</TH><TH className="text-right">Tunjangan</TH><TH className="text-right">Potongan</TH><TH className="text-right">Net</TH>
                  </TR>
                </THead>
                <TBody>
                  {period.payslips.map((slip) => (
                    <TR key={slip.id}>
                      <TD className="max-w-[280px] font-medium text-slate-900 dark:text-slate-100">
                        {slip.employee.code} — {slip.employee.name}
                      </TD>
                      <TD>{slip.employee.position ?? '—'}</TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(slip.baseSalary)}</TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(slip.allowances)}</TD>
                      <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(slip.deductions)}</TD>
                      <TD className="whitespace-nowrap text-right font-medium tabular-nums">{formatRupiah(slip.net)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </Card>
          ))}
        </div>
      )}

      <p className="mt-6 flex items-center gap-1.5 text-xs text-slate-400">
        <Lock className="h-3.5 w-3.5" /> Data payroll sensitif — hanya role dengan hr.view yang dapat mengakses.
      </p>
    </div>
  )
}

// ── Posting payroll DRAFT: pilih rekening pembayaran → konfirmasi → PUT ──
function PostSection({ period, paymentAccounts, onPosted }: {
  period: PayrollPeriod
  paymentAccounts: { id: string; code: string; name: string; type: string }[]
  onPosted: (journalEntryId?: string) => void
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const [accountId, setAccountId] = useState('')

  // Pilih rekening pertama otomatis begitu master data tersedia
  useEffect(() => {
    if (!accountId && paymentAccounts.length > 0) setAccountId(paymentAccounts[0].id)
  }, [accountId, paymentAccounts])

  const post = useMutation({
    mutationFn: (input: { periodId: string; paymentAccountId: string }) =>
      api<PostedPeriod>('/hr/payroll', { method: 'PUT', body: JSON.stringify(input) }),
    onSuccess: (posted) => onPosted(posted.journalEntryId ?? undefined),
    onError: (e) => toast.error('Gagal posting payroll', e.message),
  })

  const start = async () => {
    if (!accountId) { toast.error('Pilih rekening pembayaran terlebih dahulu'); return }
    const answer = await confirm({
      title: `Posting ${periodLabel(period.year, period.month)}?`,
      message: `Jurnal gaji sebesar ${formatRupiah(period.totalNet)} akan diposting ke pembukuan dan periode tidak dapat diubah lagi.`,
      confirmLabel: 'Posting Payroll',
      danger: true,
    })
    if (answer === null) return
    post.mutate({ periodId: period.id, paymentAccountId: accountId })
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/60 px-5 py-3 dark:border-slate-800 dark:bg-slate-800/30">
      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Rekening Pembayaran:</span>
      <Select value={accountId} onChange={(e) => setAccountId(e.target.value)} className="w-64" aria-label="Rekening pembayaran payroll">
        {paymentAccounts.length === 0 && <option value="">Memuat rekening...</option>}
        {paymentAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name} ({a.type})</option>)}
      </Select>
      <Button variant="danger" size="sm" loading={post.isPending} onClick={start}>
        <ReceiptText className="h-3.5 w-3.5" /> Posting Payroll
      </Button>
    </div>
  )
}
