'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiClientError } from '@/lib/api'
import { formatDate, formatNumber, formatRupiah } from '@/lib/utils'
import {
  Button, Card, CardHeader, PageHeader, Table, THead, TH, TBody, TR, TD, Badge,
  EmptyState, ErrorState, LoadingState, statusLabel,
} from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'

// ── Shapes GET /platform (hanya via akun platform admin; /auth/me tidak tersedia untuk user ini) ──
interface PlatformTenant {
  id: string
  name: string
  slug: string
  status: string
  createdAt: string
  users: number
  branches: number
  aiCalls: number
  subscription: { plan: string; status: string; currentPeriodEnd: string } | null
}

interface PendingInvoice {
  id: string
  tenant: { name: string; slug: string }
  plan: { code: string; name: string; priceMonthly: string | number }
  periodStart: string
  periodEnd: string
  amount: string | number
  reference: string | null
}

interface PlatformPayload {
  tenants: PlatformTenant[]
  pendingInvoices: PendingInvoice[]
}

export default function PlatformPage() {
  const qc = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['platform'],
    queryFn: () => api<PlatformPayload>('/platform'),
    refetchInterval: 60_000,
    retry: false,
  })

  const setStatus = useMutation({
    mutationFn: (input: { tenantId: string; status: 'ACTIVE' | 'SUSPENDED' }) =>
      api<{ updated: boolean; status: string }>('/platform', { method: 'PUT', body: JSON.stringify(input) }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['platform'] })
      if (res.status === 'SUSPENDED') {
        toast.success('Tenant disuspend', 'Semua sesi anggota tenant telah dicabut (logout paksa).')
      } else {
        toast.success('Tenant diaktifkan', 'Anggota tenant dapat login kembali.')
      }
    },
    onError: (e) => toast.error('Gagal mengubah status tenant', e.message),
  })

  const confirmPayment = useMutation({
    mutationFn: (invoiceId: string) =>
      api<{ paid: boolean; plan: string }>('/platform', { method: 'POST', body: JSON.stringify({ invoiceId }) }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['platform'] })
      toast.success('Pembayaran dikonfirmasi', `Plan ${res.plan} kini aktif dan periode langganan diperpanjang 30 hari.`)
    },
    onError: (e) => toast.error('Gagal mengonfirmasi pembayaran', e.message),
  })

  // ── Konfirmasi toggle suspend/aktifkan → PUT /platform ──
  async function toggleTenant(t: PlatformTenant) {
    const suspending = t.status !== 'SUSPENDED'
    const confirmed = await confirm({
      title: suspending ? `Suspend tenant ${t.name}?` : `Aktifkan tenant ${t.name}?`,
      message: suspending
        ? `Tenant "${t.name}" (${t.slug}) akan disuspend. Semua sesi anggota akan direvoke (logout paksa) dan anggota tidak dapat login.`
        : `Tenant "${t.name}" (${t.slug}) akan diaktifkan kembali dan anggota dapat login.`,
      danger: suspending,
      confirmLabel: suspending ? 'Ya, suspend' : 'Aktifkan',
    })
    if (confirmed === null) return
    setStatus.mutate({ tenantId: t.id, status: suspending ? 'SUSPENDED' : 'ACTIVE' })
  }

  // ── Konfirmasi pembayaran invoice → POST /platform ──
  async function confirmInvoice(inv: PendingInvoice) {
    const confirmed = await confirm({
      title: 'Konfirmasi pembayaran?',
      message: `Invoice plan ${inv.plan.name} untuk ${inv.tenant.name} sebesar ${formatRupiah(inv.amount)} akan ditandai LUNAS dan subscription tenant diperpanjang.`,
      confirmLabel: 'Ya, tandai lunas',
    })
    if (confirmed === null) return
    confirmPayment.mutate(inv.id)
  }

  // Guard tanpa useSession: platform admin tidak punya tenant membership (/auth/me → 401)
  if (error && error instanceof ApiClientError && error.code === 'FORBIDDEN') {
    return (
      <div>
        <PageHeader title="Platform Console" description="Administrasi tenant dan invoice langganan platform" />
        <ErrorState message="Khusus platform administrator. Login dengan akun platform admin (platform@businessos.ai) untuk mengakses konsol ini." />
      </div>
    )
  }

  return (
    <div>
      <PageHeader title="Platform Console" description="Administrasi tenant, langganan, dan konfirmasi pembayaran" />

      {isLoading ? (
        <LoadingState label="Memuat data platform..." />
      ) : error ? (
        <ErrorState message={error.message} onRetry={refetch} />
      ) : data ? (
        <div className="space-y-6">
          <TenantsCard tenants={data.tenants} busy={setStatus.isPending} onToggle={(t) => void toggleTenant(t)} />
          <PendingInvoicesCard invoices={data.pendingInvoices} busy={confirmPayment.isPending} onConfirm={(inv) => void confirmInvoice(inv)} />
        </div>
      ) : null}
    </div>
  )
}

// ── Section: daftar tenant ──
function TenantsCard({ tenants, busy, onToggle }: {
  tenants: PlatformTenant[]
  busy: boolean
  onToggle: (t: PlatformTenant) => void
}) {
  return (
    <Card>
      <CardHeader title="Tenants" subtitle={`Seluruh tenant terdaftar (${tenants.length}) — auto-refresh tiap 60 detik`} />
      {tenants.length === 0 ? (
        <EmptyState title="Belum ada tenant" description="Tenant akan muncul saat pendaftaran pertama." />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Nama</TH><TH>Status</TH><TH>Plan</TH><TH>Users</TH><TH>Branches</TH><TH>AI Calls</TH>
              <TH>Terdaftar</TH><TH className="text-right">Aksi</TH>
            </TR>
          </THead>
          <TBody>
            {tenants.map((t) => (
              <TR key={t.id}>
                <TD>
                  <p className="font-medium text-slate-900 dark:text-slate-100">{t.name}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{t.slug}</p>
                </TD>
                <TD><TenantStatusBadge status={t.status} /></TD>
                <TD>
                  {t.subscription ? (
                    <div>
                      <p className="font-medium text-slate-800 dark:text-slate-200">{t.subscription.plan}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        s/d {formatDate(t.subscription.currentPeriodEnd)}
                      </p>
                    </div>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </TD>
                <TD className="tabular-nums">{formatNumber(t.users)}</TD>
                <TD className="tabular-nums">{formatNumber(t.branches)}</TD>
                <TD className="tabular-nums">{formatNumber(t.aiCalls)}</TD>
                <TD className="whitespace-nowrap">{formatDate(t.createdAt)}</TD>
                <TD className="text-right">
                  <Button
                    variant={t.status === 'SUSPENDED' ? 'secondary' : 'outline'}
                    size="sm"
                    disabled={busy}
                    onClick={() => onToggle(t)}
                  >
                    {t.status === 'SUSPENDED' ? 'Aktifkan' : 'Suspend'}
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </Card>
  )
}

// ── Badge status tenant: ACTIVE emerald (STATUS_STYLES), SUSPENDED rose eksplisit ──
function TenantStatusBadge({ status }: { status: string }) {
  if (status === 'SUSPENDED') {
    return (
      <span className="inline-flex items-center rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:bg-rose-950 dark:text-rose-300">
        Suspended
      </span>
    )
  }
  return <Badge status={status}>{statusLabel(status)}</Badge>
}

// ── Section: invoice menunggu konfirmasi ──
function PendingInvoicesCard({ invoices, busy, onConfirm }: {
  invoices: PendingInvoice[]
  busy: boolean
  onConfirm: (inv: PendingInvoice) => void
}) {
  return (
    <Card>
      <CardHeader
        title="Invoice Menunggu Konfirmasi"
        subtitle="Transfer manual dari tenant — verifikasi lalu tandai lunas untuk mengaktifkan/memperpanjang subscription"
      />
      {invoices.length === 0 ? (
        <EmptyState title="Tidak ada invoice tertunda" description="Semua invoice platform sudah dikonfirmasi." />
      ) : (
        <Table>
          <THead>
            <TR><TH>Tenant</TH><TH>Plan</TH><TH>Periode</TH><TH>Amount</TH><TH>Reference</TH><TH className="text-right">Aksi</TH></TR>
          </THead>
          <TBody>
            {invoices.map((inv) => (
              <TR key={inv.id}>
                <TD>
                  <p className="font-medium text-slate-900 dark:text-slate-100">{inv.tenant.name}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{inv.tenant.slug}</p>
                </TD>
                <TD>
                  <p className="font-medium text-slate-800 dark:text-slate-200">{inv.plan.name}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{formatRupiah(inv.plan.priceMonthly)}/bulan</p>
                </TD>
                <TD className="whitespace-nowrap">{formatDate(inv.periodStart)} – {formatDate(inv.periodEnd)}</TD>
                <TD className="tabular-nums">{formatRupiah(inv.amount)}</TD>
                <TD className="font-mono text-xs">{inv.reference ?? '—'}</TD>
                <TD className="text-right">
                  <Button size="sm" disabled={busy} onClick={() => onConfirm(inv)}>Konfirmasi Lunas</Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </Card>
  )
}
