'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, CheckCircle2, GitBranch, Users, X } from 'lucide-react'
import { api, ApiClientError } from '@/lib/api'
import { useCan, useSession } from '@/lib/session'
import { cn, formatDate, formatDateTime, formatNumber, formatRupiah } from '@/lib/utils'
import {
  Button, Card, CardHeader, PageHeader, Table, THead, TH, TBody, TR, TD, Badge,
  Skeleton, EmptyState, ErrorState, LoadingState, StatCard, statusLabel,
} from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'

// ── Shapes GET /billing (Decimal Prisma → string saat di-serialize) ──
interface Plan {
  id: string
  code: string
  name: string
  maxUsers: number
  maxBranches: number
  aiQuotaMonthly: number
  priceMonthly: string | number
  featuresJson: string
}

interface SubscriptionWithPlan {
  id: string
  status: string
  billingCycle: string
  currentPeriodEnd: string
  plan: Plan
}

interface PlatformInvoiceRow {
  id: string
  plan: { code: string; name: string }
  periodStart: string
  periodEnd: string
  amount: string | number
  status: string
  provider: string
  reference: string | null
  paidAt: string | null
  createdAt: string
}

interface BillingPayload {
  subscription: SubscriptionWithPlan | null
  plans: Plan[]
  invoices: PlatformInvoiceRow[]
  usage: { aiTokensLast30d: number }
  tenant: { name: string; users: number; branches: number; valuationMethod: string } | null
}

/** Shape POST /billing 201 — invoice PENDING + instruksi pembayaran provider MANUAL. */
interface ChangePlanResult {
  invoice: { id: string; reference: string | null; status: string }
  instructions: string
  plan: { code: string; name: string }
}

/** featuresJson → string[]; gagal parse / bentuk aneh → array kosong. */
function parseFeatures(featuresJson: string | null | undefined): string[] {
  if (!featuresJson) return []
  try {
    const parsed: unknown = JSON.parse(featuresJson)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((f): f is string => typeof f === 'string')
  } catch {
    return []
  }
}

/** Label fitur yang dikenal; key tak dikenal tampil apa adanya. */
const FEATURE_LABELS: Record<string, string> = {
  '*': 'Semua fitur',
  inventory: 'Inventory',
  sales: 'Penjualan',
  purchasing: 'Pembelian',
  finance: 'Keuangan',
  hr: 'HR & Payroll',
  workflow: 'Workflow & Approval',
  ai_assistant: 'AI Assistant',
  ai_bi: 'AI BI & Laporan',
  reports_basic: 'Laporan dasar',
  reports_advanced: 'Laporan lanjutan',
  branches: 'Multi-cabang',
}

function featureLabel(key: string): string {
  return FEATURE_LABELS[key] ?? key
}

const CYCLE_LABELS: Record<string, string> = { MONTHLY: 'Siklus bulanan', YEARLY: 'Siklus tahunan' }

export default function BillingPage() {
  const can = useCan()
  const { isLoading: sessionLoading } = useSession()
  const qc = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const [notice, setNotice] = useState<ChangePlanResult | null>(null)

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['billing'],
    queryFn: () => api<BillingPayload>('/billing'),
  })

  const changePlan = useMutation({
    mutationFn: (planCode: string) =>
      api<ChangePlanResult>('/billing', { method: 'POST', body: JSON.stringify({ planCode }) }),
    onSuccess: (res) => {
      setNotice(res)
      qc.invalidateQueries({ queryKey: ['billing'] })
      toast.success(
        `Invoice plan ${res.plan.name} dibuat`,
        res.invoice.reference
          ? `${res.instructions} Referensi: ${res.invoice.reference}.`
          : res.instructions,
      )
    },
    onError: (e) => {
      if (e instanceof ApiClientError && e.code === 'CONFLICT') {
        toast.error('Masih ada invoice PENDING', e.message)
      } else {
        toast.error('Gagal membuat invoice', e.message)
      }
    },
  })

  const sub = data?.subscription ?? null
  const hasPendingInvoice = (data?.invoices ?? []).some((inv) => inv.status === 'PENDING')

  const choosePlan = async (plan: Plan) => {
    const confirmed = await confirm({
      title: sub ? `Ubah plan ke ${plan.name}?` : `Berlangganan plan ${plan.name}?`,
      message: `Invoice ${formatRupiah(plan.priceMonthly)}/bulan dengan status Menunggu akan dibuat, beserta instruksi pembayaran transfer manual.`,
      confirmLabel: 'Ya, buat invoice',
    })
    if (confirmed === null) return
    changePlan.mutate(plan.code)
  }

  if (sessionLoading) return <LoadingState label="Memuat sesi..." />
  if (!can('billing.manage')) return <ErrorState message="Anda tidak memiliki akses ke halaman Billing." />

  return (
    <div>
      <PageHeader title="Billing & Langganan" description="Status langganan SaaS, pilihan plan, dan riwayat invoice platform" />

      {isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-44 rounded-xl" />
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Skeleton className="h-72 rounded-xl" />
            <Skeleton className="h-72 rounded-xl" />
            <Skeleton className="h-72 rounded-xl" />
            <Skeleton className="h-72 rounded-xl" />
          </div>
        </div>
      ) : error ? (
        <ErrorState message={error.message} onRetry={refetch} />
      ) : data ? (
        <div className="space-y-6">
          {notice && (
            <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900 dark:bg-emerald-950/40">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium text-emerald-800 dark:text-emerald-300">
                  Invoice untuk plan {notice.plan.name} dibuat — menunggu pembayaran
                </p>
                <p className="mt-0.5 text-emerald-700 dark:text-emerald-400">{notice.instructions}</p>
                {notice.invoice.reference && (
                  <p className="mt-1 text-xs text-emerald-600 dark:text-emerald-500">
                    Referensi pembayaran: <span className="font-mono font-semibold">{notice.invoice.reference}</span>
                  </p>
                )}
              </div>
              <button
                type="button"
                className="rounded p-1 text-emerald-600 hover:bg-emerald-100 dark:text-emerald-400 dark:hover:bg-emerald-900/50"
                onClick={() => setNotice(null)}
                aria-label="Tutup notifikasi"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          <Card>
            <CardHeader
              title="Status Langganan"
              subtitle={data.tenant ? `Tenant: ${data.tenant.name} • Valuasi ${data.tenant.valuationMethod}` : undefined}
              action={sub && <Badge status={sub.status}>{statusLabel(sub.status)}</Badge>}
            />
            {sub ? (
              <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 lg:grid-cols-5">
                <StatCard label="Plan aktif" value={sub.plan.name} sub={CYCLE_LABELS[sub.billingCycle] ?? sub.billingCycle} />
                <StatCard label="Periode berjalan s/d" value={formatDate(sub.currentPeriodEnd)} sub="Diperpanjang setelah lunas" />
                <StatCard
                  label="Pengguna"
                  value={`${formatNumber(data.tenant?.users ?? 0)} / ${formatNumber(sub.plan.maxUsers)}`}
                  sub="Terpakai / batas plan"
                />
                <StatCard
                  label="Cabang"
                  value={`${formatNumber(data.tenant?.branches ?? 0)} / ${formatNumber(sub.plan.maxBranches)}`}
                  sub="Terpakai / batas plan"
                />
                <StatCard
                  label="AI token 30 hari terakhir"
                  value={formatNumber(data.usage.aiTokensLast30d)}
                  sub={`Kuota ${formatNumber(sub.plan.aiQuotaMonthly)}/bulan`}
                />
              </div>
            ) : (
              <EmptyState
                title="Belum berlangganan"
                description="Pilih salah satu plan di bawah untuk memulai langganan tenant ini."
              />
            )}
          </Card>

          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Pilihan Plan</h2>
              {hasPendingInvoice && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  Masih ada invoice menunggu pembayaran — lunasi terlebih dulu sebelum mengubah plan.
                </p>
              )}
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
              {data.plans.map((plan) => (
                <PlanCard
                  key={plan.id}
                  plan={plan}
                  isActive={sub?.plan.code === plan.code}
                  hasSubscription={!!sub}
                  busy={changePlan.isPending && changePlan.variables === plan.code}
                  onChoose={() => void choosePlan(plan)}
                />
              ))}
            </div>
          </section>

          <Card>
            <CardHeader title="Riwayat Invoice" subtitle="Invoice platform dan status pembayaran" />
            {data.invoices.length === 0 ? (
              <EmptyState title="Belum ada invoice" description="Invoice akan muncul setelah Anda memilih plan." />
            ) : (
              <Table>
                <THead>
                  <TR><TH>Tanggal</TH><TH>Plan</TH><TH>Periode</TH><TH>Amount</TH><TH>Status</TH><TH>Reference</TH></TR>
                </THead>
                <TBody>
                  {data.invoices.map((inv) => (
                    <TR key={inv.id}>
                      <TD className="whitespace-nowrap">{formatDateTime(inv.createdAt)}</TD>
                      <TD className="font-medium text-slate-900 dark:text-slate-100">{inv.plan.name}</TD>
                      <TD className="whitespace-nowrap">{formatDate(inv.periodStart)} – {formatDate(inv.periodEnd)}</TD>
                      <TD className="tabular-nums">{formatRupiah(inv.amount)}</TD>
                      <TD>
                        <Badge status={inv.status === 'CANCELLED' ? undefined : inv.status}>
                          {statusLabel(inv.status)}
                        </Badge>
                      </TD>
                      <TD className="font-mono text-xs">{inv.reference ?? '—'}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
        </div>
      ) : null}
    </div>
  )
}

// ── Kartu plan: harga, kuota, fitur, tombol pilih/upgrade ──
function PlanCard({ plan, isActive, hasSubscription, busy, onChoose }: {
  plan: Plan
  isActive: boolean
  hasSubscription: boolean
  busy: boolean
  onChoose: () => void
}) {
  const features = parseFeatures(plan.featuresJson)

  return (
    <Card className={cn('flex flex-col', isActive && 'ring-1 ring-indigo-500')}>
      <div className="flex-1 p-5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{plan.name}</h3>
          {isActive && <Badge status="ACTIVE">Aktif</Badge>}
        </div>
        <p className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
          {formatRupiah(plan.priceMonthly)}
          <span className="text-xs font-normal text-slate-500 dark:text-slate-400">/bulan</span>
        </p>
        <dl className="mt-3 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
          <div className="flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5 shrink-0" />
            <dd>Maks {formatNumber(plan.maxUsers)} pengguna</dd>
          </div>
          <div className="flex items-center gap-1.5">
            <GitBranch className="h-3.5 w-3.5 shrink-0" />
            <dd>Maks {formatNumber(plan.maxBranches)} cabang</dd>
          </div>
          <div className="flex items-center gap-1.5">
            <Bot className="h-3.5 w-3.5 shrink-0" />
            <dd>{plan.aiQuotaMonthly === 0 ? 'Tanpa kuota AI' : `${formatNumber(plan.aiQuotaMonthly)} AI token/bulan`}</dd>
          </div>
        </dl>
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {features.map((f, i) => (
            <li
              key={`${f}-${i}`}
              className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
            >
              {featureLabel(f)}
            </li>
          ))}
        </ul>
      </div>
      <div className="border-t border-slate-100 p-4 dark:border-slate-800">
        <Button className="w-full" size="sm" disabled={isActive} loading={busy && !isActive} onClick={onChoose}>
          {isActive ? 'Plan Aktif' : hasSubscription ? 'Upgrade' : 'Pilih Plan'}
        </Button>
      </div>
    </Card>
  )
}
