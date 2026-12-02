'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, qs } from '@/lib/api'
import { formatRupiah, formatDate, cn } from '@/lib/utils'
import { Card, CardHeader, PageHeader, ErrorState, EmptyState, StatCard, Toolbar, Skeleton, Table, THead, TH, TBody, TR, TD, Input, Button } from '@/components/ui'
import { exportCsv } from '@/lib/export-csv'
import { exportExcel } from '@/lib/export-excel'
import { useToast } from '@/components/toast'
import { CheckCircle2, XCircle, Download, FileSpreadsheet, Printer } from 'lucide-react'

// ── Report registry ──
const REPORTS = [
  { id: 'trial-balance', label: 'Neraca Saldo' },
  { id: 'pnl', label: 'Laba Rugi' },
  { id: 'balance-sheet', label: 'Neraca' },
  { id: 'ar-aging', label: 'Umur Piutang' },
  { id: 'ap-aging', label: 'Umur Utang' },
  { id: 'cash-flow', label: 'Arus Kas' },
  { id: 'consolidation', label: 'Konsolidasi' },
] as const
type ReportId = (typeof REPORTS)[number]['id']

const AS_OF_REPORTS: ReadonlySet<ReportId> = new Set<ReportId>(['trial-balance', 'balance-sheet', 'ar-aging', 'ap-aging'])

const ACCOUNT_TYPE_LABEL: Record<string, string> = {
  ASSET: 'Aset', LIABILITY: 'Liabilitas', EQUITY: 'Ekuitas', REVENUE: 'Pendapatan', EXPENSE: 'Beban',
}
const SOURCE_TYPE_LABEL: Record<string, string> = {
  MANUAL: 'Manual', SALES_INVOICE: 'Invoice Penjualan', PURCHASE_INVOICE: 'Invoice Pembelian',
  SALES_PAYMENT: 'Pelunasan Penjualan', PURCHASE_PAYMENT: 'Pelunasan Pembelian', REVERSAL: 'Reversal',
}

// ── Payload shapes (Decimal → string) ──
interface TbRow { code: string; name: string; type: string; debit: string; credit: string; balance: string }
interface TbPayload { rows: TbRow[]; totalDebit: string; totalCredit: string; asOf: string }
interface PnlLine { code: string; name: string; amount: string }
interface PnlPayload {
  from: string; to: string; revenue: string; expense: string; netProfit: string; marginPercent: string
  revenueRows: PnlLine[]; expenseRows: PnlLine[]
}
interface BsRow { code: string; name: string; type: string; balance: string }
interface BsPayload {
  asOf: string
  rows: BsRow[]
  assets: string
  liabilities: string
  equity: string
  currentEarnings?: string
  totalEquity?: string
  checkEquity: string
}
interface AgingBucket { key: string; label: string; min: number; max: number }
interface ArPayload { asOf: string; grandTotal: string; buckets: AgingBucket[]; customers: { code: string; name: string; total: string; current: string; d30: string; d60: string; d90: string }[] }
interface ApPayload { asOf: string; grandTotal: string; suppliers: { code: string; name: string; total: string }[] }
interface CfMovement { date: string; code: string; description: string; sourceType: string; debit: string; credit: string }
interface CfPayload { from: string; to: string; inflow: string; outflow: string; net: string; movements: CfMovement[] }
interface ConsolidationCompanyRow { companyId: string; code: string; name: string; revenue: string; expense: string; net: string }
interface ConsolidationPayload {
  from: string
  to: string
  companies: ConsolidationCompanyRow[]
  consolidated: { revenue: string; expense: string; net: string }
}

type ReportData =
  | { kind: 'trial-balance'; payload: TbPayload }
  | { kind: 'pnl'; payload: PnlPayload }
  | { kind: 'balance-sheet'; payload: BsPayload }
  | { kind: 'ar-aging'; payload: ArPayload }
  | { kind: 'ap-aging'; payload: ApPayload }
  | { kind: 'cash-flow'; payload: CfPayload }
  | { kind: 'consolidation'; payload: ConsolidationPayload }

async function fetchReport(report: ReportId, dates: { asOf?: string; from?: string; to?: string }): Promise<ReportData> {
  if (report === 'consolidation') {
    const payload = await api<ConsolidationPayload>('/companies/consolidation', {
      method: 'POST',
      body: JSON.stringify({ from: dates.from, to: dates.to }),
    })
    return { kind: 'consolidation', payload }
  }
  const path = `/finance/reports${qs({ report, asOf: dates.asOf, from: dates.from, to: dates.to })}`
  switch (report) {
    case 'trial-balance': return { kind: report, payload: await api<TbPayload>(path) }
    case 'pnl': return { kind: report, payload: await api<PnlPayload>(path) }
    case 'balance-sheet': return { kind: report, payload: await api<BsPayload>(path) }
    case 'ar-aging': return { kind: report, payload: await api<ArPayload>(path) }
    case 'ap-aging': return { kind: report, payload: await api<ApPayload>(path) }
    case 'cash-flow': return { kind: report, payload: await api<CfPayload>(path) }
  }
}

function toDateInput(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function isZero(v: string): boolean {
  return Math.abs(Number(v)) < 0.005
}

/** Susun payload laporan aktif menjadi baris CSV (angka mentah agar mudah diolah Excel). */
function buildReportCsv(data: ReportData): { filename: string; headers: string[]; rows: (string | number)[][] } {
  switch (data.kind) {
    case 'trial-balance': {
      const rows: (string | number)[][] = data.payload.rows.map((r) => [
        r.code, r.name, ACCOUNT_TYPE_LABEL[r.type] ?? r.type, Number(r.debit), Number(r.credit), Number(r.balance),
      ])
      rows.push(['TOTAL', '', '', Number(data.payload.totalDebit), Number(data.payload.totalCredit), ''])
      return { filename: 'neraca-saldo', headers: ['Kode', 'Akun', 'Tipe', 'Debit', 'Kredit', 'Saldo'], rows }
    }
    case 'pnl': {
      const rows: (string | number)[][] = [
        ...data.payload.revenueRows.map((r) => ['Pendapatan', r.code, r.name, Number(r.amount)] as (string | number)[]),
        ...data.payload.expenseRows.map((r) => ['Beban', r.code, r.name, Number(r.amount)] as (string | number)[]),
      ]
      return { filename: 'laba-rugi', headers: ['Seksi', 'Kode', 'Akun', 'Jumlah'], rows }
    }
    case 'balance-sheet': {
      return {
        filename: 'neraca',
        headers: ['Kode', 'Akun', 'Tipe', 'Saldo'],
        rows: data.payload.rows.map((r) => [r.code, r.name, ACCOUNT_TYPE_LABEL[r.type] ?? r.type, Number(r.balance)]),
      }
    }
    case 'ar-aging': {
      const b = (k: string) => data.payload.buckets.find((x) => x.key === k)?.label ?? k
      return {
        filename: 'umur-piutang',
        headers: ['Kode', 'Pelanggan', b('current'), b('d30'), b('d60'), b('d90'), 'Total'],
        rows: data.payload.customers.map((c) => [c.code, c.name, Number(c.current), Number(c.d30), Number(c.d60), Number(c.d90), Number(c.total)]),
      }
    }
    case 'ap-aging': {
      return {
        filename: 'umur-utang',
        headers: ['Kode', 'Supplier', 'Total'],
        rows: data.payload.suppliers.map((s) => [s.code, s.name, Number(s.total)]),
      }
    }
    case 'cash-flow': {
      return {
        filename: 'arus-kas',
        headers: ['Tanggal', 'Jurnal', 'Deskripsi', 'Sumber', 'Debit', 'Kredit'],
        rows: data.payload.movements.map((m) => [
          m.date, m.code, m.description, SOURCE_TYPE_LABEL[m.sourceType] ?? m.sourceType, Number(m.debit), Number(m.credit),
        ]),
      }
    }
    case 'consolidation': {
      const rows: (string | number)[][] = data.payload.companies.map((c) => [
        c.code, c.name, Number(c.revenue), Number(c.expense), Number(c.net),
      ])
      rows.push([
        'KONSOLIDASI',
        'Total Gabungan',
        Number(data.payload.consolidated.revenue),
        Number(data.payload.consolidated.expense),
        Number(data.payload.consolidated.net),
      ])
      return {
        filename: 'konsolidasi',
        headers: ['Kode Entitas', 'Nama Perusahaan', 'Pendapatan', 'Beban', 'Laba Bersih'],
        rows,
      }
    }
  }
}

export default function FinanceReportsPage() {
  const toast = useToast()
  const [report, setReport] = useState<ReportId>('trial-balance')
  const [asOf, setAsOf] = useState(() => toDateInput(new Date()))
  const [from, setFrom] = useState(() => toDateInput(new Date(new Date().getFullYear(), new Date().getMonth(), 1)))
  const [to, setTo] = useState(() => toDateInput(new Date()))
  const [exportingExcel, setExportingExcel] = useState(false)

  const usesAsOf = AS_OF_REPORTS.has(report)
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['finance-reports', report, asOf, from, to],
    queryFn: () => fetchReport(report, usesAsOf ? { asOf } : { from, to }),
  })

  const handleExport = () => {
    if (!data) return
    const { filename, headers, rows } = buildReportCsv(data)
    const period = usesAsOf ? asOf : `${from}_sd_${to}`
    exportCsv(`${filename}-${period}`, headers, rows)
  }

  const handleExportExcel = async () => {
    if (!data) return
    setExportingExcel(true)
    try {
      const { filename, headers, rows } = buildReportCsv(data)
      const period = usesAsOf ? asOf : `${from}_sd_${to}`
      const sheetLabel = REPORTS.find((r) => r.id === report)?.label ?? filename
      await exportExcel(`${filename}-${period}`, sheetLabel, headers, rows)
      toast.success('Ekspor Excel berhasil')
    } catch (e) {
      toast.error('Ekspor Excel gagal', e instanceof Error ? e.message : 'Terjadi kesalahan')
    } finally {
      setExportingExcel(false)
    }
  }

  return (
    <div>
      <PageHeader title="Laporan Keuangan" description="Neraca saldo, laba rugi, neraca, umur piutang/utang, dan arus kas" />

      <Card>
        <Toolbar>
          <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            {REPORTS.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setReport(r.id)}
                className={cn(
                  'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                  report === r.id
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200',
                )}
              >
                {r.label}
              </button>
            ))}
          </div>
          <div className="ml-auto flex flex-wrap items-end gap-2">
            {usesAsOf ? (
              <div>
                <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Per Tanggal</span>
                <Input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="w-40" />
              </div>
            ) : (
              <>
                <div>
                  <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Dari</span>
                  <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
                </div>
                <div>
                  <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Sampai</span>
                  <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
                </div>
              </>
            )}
            <div className="no-print flex flex-wrap gap-2">
              <Button variant="outline" onClick={handleExport} disabled={!data || isLoading}>
                <Download className="h-4 w-4" /> Ekspor CSV
              </Button>
              <Button variant="outline" onClick={() => void handleExportExcel()} disabled={!data || isLoading} loading={exportingExcel}>
                <FileSpreadsheet className="h-4 w-4" /> Ekspor Excel
              </Button>
              <Button variant="outline" onClick={() => window.print()} disabled={!data || isLoading}>
                <Printer className="h-4 w-4" /> Cetak / PDF
              </Button>
            </div>
          </div>
        </Toolbar>

        <p className="px-4 pt-3 text-xs text-slate-400 dark:text-slate-500">Sumber: jurnal terposting</p>

        {isLoading && <Skeleton className="m-4 h-96" />}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data?.kind === 'trial-balance' && <TrialBalanceView data={data.payload} />}
        {data?.kind === 'pnl' && <PnlView data={data.payload} />}
        {data?.kind === 'balance-sheet' && <BalanceSheetView data={data.payload} />}
        {data?.kind === 'ar-aging' && <ArAgingView data={data.payload} />}
        {data?.kind === 'ap-aging' && <ApAgingView data={data.payload} />}
        {data?.kind === 'cash-flow' && <CashFlowView data={data.payload} />}
        {data?.kind === 'consolidation' && <ConsolidationView data={data.payload} />}
      </Card>
    </div>
  )
}

// ── Neraca Saldo ──
function TrialBalanceView({ data }: { data: TbPayload }) {
  const balanced = Math.abs(Number(data.totalDebit) - Number(data.totalCredit)) < 0.005
  return (
    <Table>
      <THead>
        <TR>
          <TH>Kode</TH><TH>Nama Akun</TH><TH>Tipe</TH>
          <TH className="text-right">Debit</TH><TH className="text-right">Kredit</TH><TH className="text-right">Saldo</TH>
        </TR>
      </THead>
      <TBody>
        {data.rows.map((r) => (
          <TR key={r.code}>
            <TD className="font-medium text-slate-900 dark:text-slate-100">{r.code}</TD>
            <TD>{r.name}</TD>
            <TD className="text-xs text-slate-500 dark:text-slate-400">{ACCOUNT_TYPE_LABEL[r.type] ?? r.type}</TD>
            <TD className="text-right tabular-nums">{Number(r.debit) === 0 ? '—' : formatRupiah(r.debit)}</TD>
            <TD className="text-right tabular-nums">{Number(r.credit) === 0 ? '—' : formatRupiah(r.credit)}</TD>
            <TD className="text-right tabular-nums font-medium">{formatRupiah(r.balance)}</TD>
          </TR>
        ))}
        <TR className="bg-slate-50 dark:bg-slate-800/50">
          <TD colSpan={3} className="font-semibold text-slate-900 dark:text-slate-100">Total</TD>
          <TD className="text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">{formatRupiah(data.totalDebit)}</TD>
          <TD className="text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">{formatRupiah(data.totalCredit)}</TD>
          <TD className="text-right">
            {balanced ? (
              <span className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" /> BALANCE ✓
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-semibold text-rose-600 dark:text-rose-400">
                <XCircle className="h-4 w-4" /> TIDAK SEIMBANG
              </span>
            )}
          </TD>
        </TR>
      </TBody>
    </Table>
  )
}

// ── Laba Rugi ──
function PnlView({ data }: { data: PnlPayload }) {
  return (
    <div className="space-y-5 p-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Pendapatan" value={formatRupiah(data.revenue)} />
        <StatCard label="Beban" value={formatRupiah(data.expense)} />
        <StatCard label="Laba Bersih" value={formatRupiah(data.netProfit)} sub={`Margin ${data.marginPercent}%`} />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Pendapatan" subtitle={`${formatDate(data.from)} — ${formatDate(data.to)}`} />
          {data.revenueRows.length === 0 ? (
            <EmptyState title="Tidak ada pendapatan tercatat" description="Belum ada jurnal pendapatan terposting pada periode ini." />
          ) : (
            <Table>
              <THead><TR><TH>Akun</TH><TH className="text-right">Jumlah</TH></TR></THead>
              <TBody>
                {data.revenueRows.map((r) => (
                  <TR key={r.code}>
                    <TD><span className="font-medium text-slate-900 dark:text-slate-100">{r.code}</span> — {r.name}</TD>
                    <TD className="text-right tabular-nums">{formatRupiah(r.amount)}</TD>
                  </TR>
                ))}
                <TR className="bg-slate-50 dark:bg-slate-800/50">
                  <TD className="font-semibold text-slate-900 dark:text-slate-100">Total Pendapatan</TD>
                  <TD className="text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">{formatRupiah(data.revenue)}</TD>
                </TR>
              </TBody>
            </Table>
          )}
        </Card>
        <Card>
          <CardHeader title="Beban" subtitle={`${formatDate(data.from)} — ${formatDate(data.to)}`} />
          {data.expenseRows.length === 0 ? (
            <EmptyState title="Tidak ada beban tercatat" description="Belum ada jurnal beban terposting pada periode ini." />
          ) : (
            <Table>
              <THead><TR><TH>Akun</TH><TH className="text-right">Jumlah</TH></TR></THead>
              <TBody>
                {data.expenseRows.map((r) => (
                  <TR key={r.code}>
                    <TD><span className="font-medium text-slate-900 dark:text-slate-100">{r.code}</span> — {r.name}</TD>
                    <TD className="text-right tabular-nums">{formatRupiah(r.amount)}</TD>
                  </TR>
                ))}
                <TR className="bg-slate-50 dark:bg-slate-800/50">
                  <TD className="font-semibold text-slate-900 dark:text-slate-100">Total Beban</TD>
                  <TD className="text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">{formatRupiah(data.expense)}</TD>
                </TR>
              </TBody>
            </Table>
          )}
        </Card>
      </div>
    </div>
  )
}

// ── Neraca ──
const BS_GROUPS = [
  { type: 'ASSET', label: 'Aset' },
  { type: 'LIABILITY', label: 'Liabilitas' },
  { type: 'EQUITY', label: 'Ekuitas' },
] as const

function BalanceSheetView({ data }: { data: BsPayload }) {
  const effectiveEquity = data.totalEquity ?? data.equity
  const currentEarningsNum = Number(data.currentEarnings ?? 0)
  return (
    <div className="space-y-5 p-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <StatCard label="Total Aset" value={formatRupiah(data.assets)} />
        <StatCard label="Total Liabilitas" value={formatRupiah(data.liabilities)} />
        <StatCard label="Laba Periode Berjalan" value={formatRupiah(currentEarningsNum)} />
        <StatCard label="Total Ekuitas" value={formatRupiah(effectiveEquity)} />
      </div>
      <div className="flex items-center gap-2 text-sm">
        {isZero(data.checkEquity) ? (
          <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-4 w-4" /> Aset − Liabilitas − Ekuitas = 0 (seimbang)
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400">
            <XCircle className="h-4 w-4" /> Selisih ekuitas (checkEquity): {formatRupiah(data.checkEquity)}
          </span>
        )}
      </div>
      <Card>
        <CardHeader title="Posisi Keuangan" subtitle={`Per ${formatDate(data.asOf)}`} />
        <Table>
          <THead><TR><TH>Kode</TH><TH>Nama Akun</TH><TH className="text-right">Saldo</TH></TR></THead>
          <TBody>
            {BS_GROUPS.map((g) => {
              const rows = data.rows.filter((r) => r.type === g.type)
              const subtotal = rows.reduce((a, r) => a + Number(r.balance), 0) + (g.type === 'EQUITY' ? Number(data.currentEarnings ?? 0) : 0)
              return [
                <TR key={g.type} className="bg-slate-50 dark:bg-slate-800/50">
                  <TD colSpan={2} className="font-semibold text-slate-900 dark:text-slate-100">{g.label}</TD>
                  <TD className="text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">{formatRupiah(subtotal)}</TD>
                </TR>,
                ...rows.map((r) => (
                  <TR key={`${g.type}-${r.code}`}>
                    <TD className="font-medium text-slate-900 dark:text-slate-100">{r.code}</TD>
                    <TD>{r.name}</TD>
                    <TD className="text-right tabular-nums">{formatRupiah(r.balance)}</TD>
                  </TR>
                )),
                ...(g.type === 'EQUITY' ? [<BalanceSheetRowExtras key="RE-YTD" currentEarnings={data.currentEarnings} />] : []),
              ]
            })}
          </TBody>
        </Table>
      </Card>
    </div>
  )
}

function BalanceSheetRowExtras({ currentEarnings }: { currentEarnings?: string }) {
  if (currentEarnings === undefined || Math.abs(Number(currentEarnings)) < 0.005) return null
  return (
    <TR className="bg-indigo-50/40 dark:bg-indigo-950/30">
      <TD className="font-medium text-indigo-700 dark:text-indigo-300">RE-YTD</TD>
      <TD className="text-indigo-700 dark:text-indigo-300">Laba/Rugi Periode Berjalan (Unclosed)</TD>
      <TD className="text-right tabular-nums font-medium text-indigo-700 dark:text-indigo-300">
        {formatRupiah(currentEarnings)}
      </TD>
    </TR>
  )
}

function ConsolidationView({ data }: { data: ConsolidationPayload }) {
  return (
    <div className="space-y-5 p-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Pendapatan Konsolidasi" value={formatRupiah(data.consolidated.revenue)} />
        <StatCard label="Beban Konsolidasi" value={formatRupiah(data.consolidated.expense)} />
        <StatCard
          label="Laba Bersih Konsolidasi"
          value={formatRupiah(data.consolidated.net)}
        />
      </div>
      <Card>
        <CardHeader title="Rincian Per Perusahaan" subtitle={`Periode ${formatDate(data.from)} — ${formatDate(data.to)}`} />
        {data.companies.length === 0 ? (
          <EmptyState title="Belum ada perusahaan" description="Tambahkan entitas perusahaan untuk melihat konsolidasi." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Kode</TH><TH>Nama Entitas</TH>
                <TH className="text-right">Pendapatan</TH><TH className="text-right">Beban</TH><TH className="text-right">Laba Bersih</TH>
              </TR>
            </THead>
            <TBody>
              {data.companies.map((c) => (
                <TR key={c.companyId}>
                  <TD className="font-medium text-slate-900 dark:text-slate-100">{c.code}</TD>
                  <TD>{c.name}</TD>
                  <TD className="text-right tabular-nums">{formatRupiah(c.revenue)}</TD>
                  <TD className="text-right tabular-nums">{formatRupiah(c.expense)}</TD>
                  <TD className={cn('text-right tabular-nums font-semibold', Number(c.net) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400')}>
                    {formatRupiah(c.net)}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  )
}

// ── Umur Piutang ──
function ArAgingView({ data }: { data: ArPayload }) {
  const bucketLabel = (key: string) => data.buckets.find((b) => b.key === key)?.label ?? key
  return (
    <div className="space-y-5 p-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StatCard label="Total Piutang Outstanding" value={formatRupiah(data.grandTotal)} sub={`Per ${formatDate(data.asOf)}`} />
        <StatCard label="Jumlah Pelanggan" value={String(data.customers.length)} sub="dengan saldo belum dibayar" />
      </div>
      <Card>
        <CardHeader title="Aging Piutang per Pelanggan" subtitle={`Per ${formatDate(data.asOf)}`} />
        {data.customers.length === 0 ? (
          <EmptyState title="Tidak ada piutang outstanding" description="Semua invoice pelanggan sudah lunas." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Kode</TH><TH>Pelanggan</TH>
                <TH className="text-right">{bucketLabel('current')}</TH>
                <TH className="text-right">{bucketLabel('d30')}</TH>
                <TH className="text-right">{bucketLabel('d60')}</TH>
                <TH className="text-right">{bucketLabel('d90')}</TH>
                <TH className="text-right">Total</TH>
              </TR>
            </THead>
            <TBody>
              {data.customers.map((c) => (
                <TR key={c.code}>
                  <TD className="font-medium text-slate-900 dark:text-slate-100">{c.code}</TD>
                  <TD>{c.name}</TD>
                  <TD className="text-right tabular-nums">{Number(c.current) === 0 ? '—' : formatRupiah(c.current)}</TD>
                  <TD className="text-right tabular-nums">{Number(c.d30) === 0 ? '—' : formatRupiah(c.d30)}</TD>
                  <TD className="text-right tabular-nums">{Number(c.d60) === 0 ? '—' : formatRupiah(c.d60)}</TD>
                  <TD className="text-right tabular-nums text-rose-600 dark:text-rose-400">{Number(c.d90) === 0 ? '—' : formatRupiah(c.d90)}</TD>
                  <TD className="text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">{formatRupiah(c.total)}</TD>
                </TR>
              ))}
              <TR className="bg-slate-50 dark:bg-slate-800/50">
                <TD colSpan={6} className="font-semibold text-slate-900 dark:text-slate-100">Grand Total</TD>
                <TD className="text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">{formatRupiah(data.grandTotal)}</TD>
              </TR>
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  )
}

// ── Umur Utang ──
function ApAgingView({ data }: { data: ApPayload }) {
  return (
    <div className="space-y-5 p-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StatCard label="Total Utang Outstanding" value={formatRupiah(data.grandTotal)} sub={`Per ${formatDate(data.asOf)}`} />
        <StatCard label="Jumlah Supplier" value={String(data.suppliers.length)} sub="dengan saldo belum dibayar" />
      </div>
      <Card>
        <CardHeader title="Utang per Supplier" subtitle={`Per ${formatDate(data.asOf)}`} />
        {data.suppliers.length === 0 ? (
          <EmptyState title="Tidak ada utang outstanding" description="Semua invoice supplier sudah lunas." />
        ) : (
          <Table>
            <THead><TR><TH>Kode</TH><TH>Supplier</TH><TH className="text-right">Total</TH></TR></THead>
            <TBody>
              {data.suppliers.map((s) => (
                <TR key={s.code}>
                  <TD className="font-medium text-slate-900 dark:text-slate-100">{s.code}</TD>
                  <TD>{s.name}</TD>
                  <TD className="text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">{formatRupiah(s.total)}</TD>
                </TR>
              ))}
              <TR className="bg-slate-50 dark:bg-slate-800/50">
                <TD colSpan={2} className="font-semibold text-slate-900 dark:text-slate-100">Grand Total</TD>
                <TD className="text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">{formatRupiah(data.grandTotal)}</TD>
              </TR>
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  )
}

// ── Arus Kas ──
function CashFlowView({ data }: { data: CfPayload }) {
  return (
    <div className="space-y-5 p-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Kas Masuk" value={formatRupiah(data.inflow)} />
        <StatCard label="Kas Keluar" value={formatRupiah(data.outflow)} />
        <StatCard label="Arus Kas Bersih" value={formatRupiah(data.net)} sub={`${formatDate(data.from)} — ${formatDate(data.to)}`} />
      </div>
      <Card>
        <CardHeader title="Mutasi Kas & Bank" subtitle="Pergerakan pada akun kas/bank dari jurnal terposting" />
        {data.movements.length === 0 ? (
          <EmptyState title="Tidak ada mutasi kas" description="Belum ada pergerakan kas/bank pada periode ini." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Tanggal</TH><TH>Jurnal</TH><TH>Deskripsi</TH><TH>Sumber</TH>
                <TH className="text-right">Debit</TH><TH className="text-right">Kredit</TH>
              </TR>
            </THead>
            <TBody>
              {data.movements.map((m, i) => (
                <TR key={`${m.code}-${i}`}>
                  <TD>{formatDate(m.date)}</TD>
                  <TD className="font-medium text-slate-900 dark:text-slate-100">{m.code}</TD>
                  <TD className="max-w-72 truncate">{m.description}</TD>
                  <TD className="text-xs text-slate-500 dark:text-slate-400">{SOURCE_TYPE_LABEL[m.sourceType] ?? m.sourceType}</TD>
                  <TD className="text-right tabular-nums">{Number(m.debit) === 0 ? '—' : formatRupiah(m.debit)}</TD>
                  <TD className="text-right tabular-nums">{Number(m.credit) === 0 ? '—' : formatRupiah(m.credit)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  )
}
