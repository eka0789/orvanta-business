'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, qs } from '@/lib/api'
import { useCan } from '@/lib/session'
import { formatRupiah, formatNumber, formatDateTime, cn } from '@/lib/utils'
import { Button, Card, CardHeader, PageHeader, ErrorState, EmptyState, Skeleton, Table, THead, TH, TBody, TR, TD, Badge, statusLabel } from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { Check, X } from 'lucide-react'

interface WorkflowStep { level: number; name: string; approverRoleCode: string; minAmount: string }
interface ApprovalAction { level: number; action: string; note: string | null; approver: { name: string }; actedAt: string }
interface ApprovalItem {
  id: string
  documentType: string
  documentNo: string | null
  amount: string
  status: string
  currentLevel: number
  requestedBy: string
  createdAt: string
  workflow: { name: string; steps: WorkflowStep[] }
  actions: ApprovalAction[]
  purchaseRequest: { code: string; notes: string | null; items: { qty: string; estPrice: string; product: { code: string; name: string } }[] } | null
}

type DecideResult =
  | { status: 'APPROVED' | 'REJECTED' | 'RETURNED' }
  | { status: 'PENDING'; nextLevel: number }

const STATUS_TABS = [
  { id: 'PENDING', label: 'Menunggu' },
  { id: 'APPROVED', label: 'Disetujui' },
  { id: 'REJECTED', label: 'Ditolak' },
] as const
type StatusTab = (typeof STATUS_TABS)[number]['id']

const DOC_TYPE_LABEL: Record<string, string> = {
  PURCHASE_REQUEST: 'Permintaan Pembelian',
  PURCHASE_ORDER: 'Order Pembelian',
  SALES_ORDER: 'Order Penjualan',
  SALES_INVOICE: 'Invoice Penjualan',
}
const ACTION_LABEL: Record<string, string> = { APPROVE: 'Disetujui', REJECT: 'Ditolak', RETURN: 'Dikembalikan' }

function describeResult(result: DecideResult): string {
  switch (result.status) {
    case 'APPROVED': return 'Disetujui penuh'
    case 'REJECTED': return 'Ditolak'
    case 'RETURNED': return 'Dikembalikan ke pemohon'
    case 'PENDING': return `Lanjut ke level ${result.nextLevel}`
  }
}

export default function ApprovalsPage() {
  const [status, setStatus] = useState<StatusTab>('PENDING')
  const qc = useQueryClient()
  const toast = useToast()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['approvals', status],
    queryFn: () => api<{ items: ApprovalItem[] }>(`/approvals${qs({ status })}`),
  })

  const can = useCan()
  const canDecide = can('approvals.decide')

  const decide = useMutation({
    mutationFn: (input: { approvalRequestId: string; action: 'APPROVE' | 'REJECT'; note: string | null }) =>
      api<DecideResult>('/approvals', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ['approvals'] })
      toast.success(describeResult(result))
    },
    onError: (e) => toast.error('Gagal memproses approval', e.message),
  })

  return (
    <div>
      <PageHeader title="Approval Inbox" description="Permintaan persetujuan dokumen dengan alur kerja bertingkat" />

      <div className="mb-4 inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
        {STATUS_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setStatus(t.id)}
            className={cn(
              'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
              status === t.id
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {isLoading && (
        <div className="space-y-4">
          {[0, 1, 2].map((i) => (
            <Card key={i} className="p-5">
              <Skeleton className="h-5 w-1/3" />
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
                <Skeleton className="h-4" /><Skeleton className="h-4" /><Skeleton className="h-4" /><Skeleton className="h-4" />
              </div>
              <Skeleton className="mt-4 h-16 w-full" />
            </Card>
          ))}
        </div>
      )}
      {error && <ErrorState message={error.message} onRetry={refetch} />}
      {data && (data.items.length === 0
        ? <EmptyState title="Tidak ada permintaan approval" description="Semua permintaan pada status ini sudah selesai." />
        : (
          <div className="space-y-4">
            {data.items.map((item) => (
              <ApprovalCard
                key={item.id}
                item={item}
                canDecide={canDecide}
                deciding={decide.isPending && decide.variables?.approvalRequestId === item.id}
                onDecide={(action, note) => decide.mutate({ approvalRequestId: item.id, action, note })}
              />
            ))}
          </div>
        ))}
    </div>
  )
}

// ── Single approval card ──
function ApprovalCard({ item, canDecide, deciding, onDecide }: {
  item: ApprovalItem
  canDecide: boolean
  deciding: boolean
  onDecide: (action: 'APPROVE' | 'REJECT', note: string | null) => void
}) {
  const confirm = useConfirm()

  const currentStep = item.workflow.steps.find((s) => s.level === item.currentLevel)
  const docTypeLabel = DOC_TYPE_LABEL[item.documentType] ?? item.documentType
  const docLabel = `${docTypeLabel} — ${item.documentNo ?? '—'}`

  const handleApprove = async () => {
    const res = await confirm({
      title: 'Setujui dokumen?',
      message: `${docLabel} sebesar ${formatRupiah(item.amount)} akan disetujui pada level ${item.currentLevel}.`,
      confirmLabel: 'Setujui',
    })
    if (res === null) return
    onDecide('APPROVE', null)
  }

  const handleReject = async () => {
    const note = await confirm({
      title: 'Tolak dokumen?',
      message: `${docLabel} akan ditolak.`,
      danger: true,
      confirmLabel: 'Tolak',
      requireText: { label: 'Catatan penolahan', placeholder: 'Contoh: Budget Q4 sudah terpakai' },
    })
    if (note === null) return
    onDecide('REJECT', note)
  }

  return (
    <Card>
      <CardHeader
        title={`${docTypeLabel} — ${item.documentNo ?? '—'}`}
        subtitle={`Alur kerja: ${item.workflow.name}`}
        action={<Badge status={item.status}>{statusLabel(item.status)}</Badge>}
      />
      <div className="space-y-5 p-5">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <MetaRow label="Jumlah" value={formatRupiah(item.amount)} />
          <MetaRow label="Tahap Saat Ini" value={currentStep ? `${currentStep.name} (Level ${currentStep.level})` : `Level ${item.currentLevel}`} />
          <MetaRow label="Pemohon" value={item.requestedBy} />
          <MetaRow label="Dibuat" value={formatDateTime(item.createdAt)} />
        </dl>

        {item.purchaseRequest && (
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">
              Rincian Permintaan Pembelian ({item.purchaseRequest.code})
            </p>
            {item.purchaseRequest.notes && (
              <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">{item.purchaseRequest.notes}</p>
            )}
            {item.purchaseRequest.items.length > 0 && (
              <Table>
                <THead><TR><TH>Produk</TH><TH className="text-right">Qty</TH><TH className="text-right">Harga Estimasi</TH><TH className="text-right">Subtotal</TH></TR></THead>
                <TBody>
                  {item.purchaseRequest.items.map((it, idx) => (
                    <TR key={idx}>
                      <TD><span className="font-medium text-slate-900 dark:text-slate-100">{it.product.code}</span> — {it.product.name}</TD>
                      <TD className="text-right tabular-nums">{formatNumber(it.qty)}</TD>
                      <TD className="text-right tabular-nums">{formatRupiah(it.estPrice)}</TD>
                      <TD className="text-right tabular-nums font-medium">{formatRupiah(Number(it.qty) * Number(it.estPrice))}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </div>
        )}

        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">Riwayat Aksi</p>
          {item.actions.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">Belum ada aksi.</p>
          ) : (
            <ul className="space-y-1.5">
              {item.actions.map((a, idx) => (
                <li key={idx} className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge status={a.action === 'APPROVE' ? 'APPROVED' : a.action === 'REJECT' ? 'REJECTED' : 'PENDING'}>
                    {ACTION_LABEL[a.action] ?? a.action}
                  </Badge>
                  <span className="text-slate-500 dark:text-slate-400">
                    Level {a.level} · {a.approver.name} · {formatDateTime(a.actedAt)}
                  </span>
                  {a.note && <span className="text-slate-600 dark:text-slate-300">— &ldquo;{a.note}&rdquo;</span>}
                </li>
              ))}
            </ul>
          )}
        </div>

        {canDecide && item.status === 'PENDING' && (
          <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Button size="sm" loading={deciding} onClick={handleApprove}>
                <Check className="h-3.5 w-3.5" /> Setujui
              </Button>
              <Button variant="danger" size="sm" disabled={deciding} onClick={handleReject}>
                <X className="h-3.5 w-3.5" /> Tolak
              </Button>
            </div>
          </div>
        )}
      </div>
    </Card>
  )
}

function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="mt-0.5 font-medium text-slate-800 dark:text-slate-200">{value}</dd>
    </div>
  )
}
