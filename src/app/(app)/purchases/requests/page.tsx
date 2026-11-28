'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatRupiah, formatNumber, formatDate } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { Button, Card, CardHeader, PageHeader, ErrorState, EmptyState, Field, Input, Select, Textarea, Table, THead, TH, TBody, TR, TD, Badge, Toolbar, Pagination, TableSkeleton, statusLabel } from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { ChevronDown, ChevronRight, Plus, Send, Trash2 } from 'lucide-react'

interface PRItem {
  id: string; qty: string; estPrice: string
  product: { code: string; name: string }
}

interface PRRow {
  id: string; code: string; requestDate: string; neededBy: string | null; status: string; notes: string | null
  branch: { code: string; name: string }
  items: PRItem[]
  approvalRequests: { id: string; status: string; currentLevel: number }[]
}

interface MasterData {
  branches: { id: string; code: string; name: string }[]
}

interface ProductOption { id: string; code: string; name: string }

interface ItemForm { productId: string; qty: string; estPrice: string }

const STATUS_OPTIONS = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CONVERTED'] as const

const APPROVAL_LABELS: Record<string, string> = {
  PENDING: 'Menunggu',
  APPROVED: 'Disetujui',
  REJECTED: 'Ditolak',
}

function emptyItem(): ItemForm {
  return { productId: '', qty: '1', estPrice: '0' }
}

export default function PurchaseRequestsPage() {
  const qc = useQueryClient()
  const can = useCan()
  const toast = useToast()
  const confirm = useConfirm()

  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [branchId, setBranchId] = useState('')
  const [neededBy, setNeededBy] = useState('')
  const [notes, setNotes] = useState('')
  const [items, setItems] = useState<ItemForm[]>([emptyItem()])
  const [formError, setFormError] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const { data: master } = useQuery({ queryKey: ['master'], queryFn: () => api<MasterData>('/master') })
  const { data: productOpts } = useQuery({
    queryKey: ['products', 'goods-active'],
    queryFn: () => api<{ items: ProductOption[]; pagination: ApiPagination }>('/products?pageSize=100&type=GOODS&status=ACTIVE'),
    enabled: showForm,
  })

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['purchase-requests', page, status],
    queryFn: () => api<{ items: PRRow[]; pagination: ApiPagination }>(`/purchases/requests${qs({ page, pageSize: 20, status: status || undefined })}`),
  })

  const create = useMutation({
    mutationFn: () => api('/purchases/requests', {
      method: 'POST',
      body: JSON.stringify({
        branchId,
        neededBy: neededBy || null,
        notes: notes.trim() || null,
        items: items.map((i) => ({ productId: i.productId, qty: Number(i.qty) || 0, estPrice: Number(i.estPrice) || 0 })),
      }),
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['purchase-requests'] })
      setShowForm(false)
      setBranchId('')
      setNeededBy('')
      setNotes('')
      setItems([emptyItem()])
      toast.success('PR dibuat', 'Permintaan pembelian berhasil dibuat.')
    },
    onError: (e) => toast.error('Gagal', e.message),
  })

  const submitApproval = useMutation({
    mutationFn: (requestId: string) =>
      api<{ purchaseRequest: { id: string; status: string }; approvalCreated: boolean }>('/purchases/requests', {
        method: 'PUT',
        body: JSON.stringify({ requestId }),
      }),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ['purchase-requests'] })
      toast.success('Approval diajukan', result.approvalCreated
        ? 'PR diajukan ke alur approval.'
        : 'PR langsung disetujui (tidak ada level approval yang dikonfigurasi).')
    },
    onError: (e) => toast.error('Gagal', e.message),
  })

  useEffect(() => {
    if (master && !branchId) setBranchId(master.branches[0]?.id ?? '')
  }, [master, branchId])

  const submitCreate = (e: FormEvent) => {
    e.preventDefault()
    setFormError(null)
    if (!branchId) { setFormError('Pilih cabang terlebih dahulu.'); return }
    if (items.some((i) => !i.productId || Number(i.qty) <= 0)) {
      setFormError('Lengkapi produk dan qty (> 0) pada setiap baris item.')
      return
    }
    create.mutate()
  }

  const submitForApproval = async (row: PRRow) => {
    const ok = await confirm({
      title: 'Ajukan Approval',
      message: `Ajukan PR ${row.code} untuk approval?`,
      confirmLabel: 'Ya, ajukan',
    })
    if (!ok) return
    setFormError(null)
    submitApproval.mutate(row.id)
  }

  const setItem = (idx: number, patch: Partial<ItemForm>) =>
    setItems((m) => m.map((it, i) => (i === idx ? { ...it, ...patch } : it)))

  const estTotal = items.reduce((a, i) => a + (Number(i.qty) || 0) * (Number(i.estPrice) || 0), 0)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Permintaan Pembelian"
        description="Purchase Request dari cabang sebelum dikonversi menjadi Purchase Order"
        action={(
          <Button
            variant={showForm ? 'outline' : 'primary'}
            onClick={() => { setShowForm((s) => !s); setFormError(null) }}
          >
            {showForm ? 'Tutup Form' : (<><Plus className="h-4 w-4" /> PR Baru</>)}
          </Button>
        )}
      />

      {showForm && (
        <Card>
          <CardHeader title="Buat Permintaan Pembelian (PR)" subtitle="PR dibuat berstatus Draf — ajukan approval dari daftar di bawah" />
          <form className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2" onSubmit={submitCreate}>
            <Field label="Cabang *">
              <Select value={branchId} onChange={(e) => setBranchId(e.target.value)} required>
                <option value="">— Pilih cabang —</option>
                {master?.branches.map((b) => <option key={b.id} value={b.id}>{b.code} — {b.name}</option>)}
              </Select>
            </Field>
            <Field label="Dibutuhkan Pada">
              <Input type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Catatan">
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Keperluan pembelian (opsional)..." />
              </Field>
            </div>

            <div className="sm:col-span-2">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Item Permintaan</p>
                <Button type="button" variant="outline" size="sm" onClick={() => setItems((m) => [...m, emptyItem()])}>
                  <Plus className="h-3.5 w-3.5" /> Tambah Item
                </Button>
              </div>
              <div className="space-y-3">
                {items.map((it, idx) => (
                  <div key={idx} className="flex flex-wrap items-end gap-2">
                    <div className="min-w-56 flex-1">
                      <Field label={idx === 0 ? 'Produk *' : ''}>
                        <Select value={it.productId} onChange={(e) => setItem(idx, { productId: e.target.value })}>
                          <option value="">— Pilih produk —</option>
                          {productOpts?.items.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
                        </Select>
                      </Field>
                    </div>
                    <div className="w-28">
                      <Field label={idx === 0 ? 'Qty *' : ''}>
                        <Input type="number" min="0" step="any" value={it.qty} onChange={(e) => setItem(idx, { qty: e.target.value })} />
                      </Field>
                    </div>
                    <div className="w-36">
                      <Field label={idx === 0 ? 'Est. Harga (Rp)' : ''}>
                        <Input type="number" min="0" step="any" value={it.estPrice} onChange={(e) => setItem(idx, { estPrice: e.target.value })} />
                      </Field>
                    </div>
                    <Button
                      type="button" variant="ghost" size="icon"
                      disabled={items.length <= 1}
                      onClick={() => setItems((m) => m.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-right text-sm font-medium text-slate-700 dark:text-slate-300">
                Estimasi Total: <span className="text-base font-semibold">{formatRupiah(estTotal)}</span>
              </p>
            </div>

            {formError && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:col-span-2 dark:bg-rose-950 dark:text-rose-300">{formError}</p>}
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => { setShowForm(false); setFormError(null) }}>Batal</Button>
              <Button type="submit" loading={create.isPending}>Simpan PR</Button>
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
        </Toolbar>

        {isLoading && (
          <Table minW={1150}>
            <THead>
              <TR>
                <TH>Kode</TH><TH>Cabang</TH><TH>Item</TH>
                <TH className="text-right">Estimasi Total</TH>
                <TH>Tgl Permintaan</TH><TH>Dibutuhkan</TH><TH>Status</TH><TH>Approval</TH><TH />
              </TR>
            </THead>
            <TableSkeleton rows={6} cols={9} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? <EmptyState title="Belum ada permintaan pembelian" description="Buat PR pertama untuk memulai proses pembelian." />
          : (
            <>
              <Table minW={1150}>
                <THead>
                  <TR>
                    <TH>Kode</TH><TH>Cabang</TH><TH>Item</TH>
                    <TH className="text-right">Estimasi Total</TH>
                    <TH>Tgl Permintaan</TH><TH>Dibutuhkan</TH><TH>Status</TH><TH>Approval</TH><TH />
                  </TR>
                </THead>
                <TBody>
                  {data.items.map((pr) => {
                    const estTotalRow = pr.items.reduce((a, i) => a + (Number(i.qty) || 0) * (Number(i.estPrice) || 0), 0)
                    const first = pr.items[0]
                    const approval = pr.approvalRequests[0]
                    const expanded = expandedId === pr.id
                    return (
                      <PRRows
                        key={pr.id}
                        pr={pr}
                        estTotalRow={estTotalRow}
                        first={first}
                        approval={approval}
                        expanded={expanded}
                        onToggle={() => setExpandedId((cur) => (cur === pr.id ? null : pr.id))}
                        canSubmitApproval={pr.status === 'DRAFT' && can('purchasing.pr.create')}
                        submitting={submitApproval.isPending && submitApproval.variables === pr.id}
                        onApprove={() => submitForApproval(pr)}
                      />
                    )
                  })}
                </TBody>
              </Table>
              <Pagination page={data.pagination.page} pageSize={data.pagination.pageSize} total={data.pagination.total} onPageChange={setPage} />
            </>
          ))}
      </Card>
    </div>
  )
}

function PRRows(props: {
  pr: PRRow
  estTotalRow: number
  first: PRItem | undefined
  approval: { id: string; status: string; currentLevel: number } | undefined
  expanded: boolean
  onToggle: () => void
  canSubmitApproval: boolean
  submitting: boolean
  onApprove: () => void
}) {
  const { pr, estTotalRow, first, approval, expanded, onToggle, canSubmitApproval, submitting, onApprove } = props
  return (
    <>
      <TR>
        <TD className="font-medium text-slate-900 dark:text-slate-100">{pr.code}</TD>
        <TD>{pr.branch.code} — {pr.branch.name}</TD>
        <TD className="max-w-[280px]">
          {first ? (
            <button type="button" onClick={onToggle} className="group flex items-center gap-1.5 text-left text-slate-700 dark:text-slate-300">
              {expanded
                ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-indigo-500" />}
              <span>
                {first.product.name}
                {pr.items.length > 1 && <span className="text-xs text-slate-400"> +{pr.items.length - 1} lainnya</span>}
              </span>
            </button>
          ) : '—'}
        </TD>
        <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(estTotalRow)}</TD>
        <TD className="whitespace-nowrap">{formatDate(pr.requestDate)}</TD>
        <TD className="whitespace-nowrap">{pr.neededBy ? formatDate(pr.neededBy) : '—'}</TD>
        <TD className="whitespace-nowrap"><Badge status={pr.status}>{statusLabel(pr.status)}</Badge></TD>
        <TD className="whitespace-nowrap">
          {approval
            ? <Badge status={approval.status}>{APPROVAL_LABELS[approval.status] ?? approval.status}</Badge>
            : <span className="text-slate-400">—</span>}
        </TD>
        <TD className="whitespace-nowrap text-right">
          {canSubmitApproval && (
            <Button variant="outline" size="sm" loading={submitting} onClick={onApprove}>
              <Send className="h-3.5 w-3.5" /> Ajukan Approval
            </Button>
          )}
        </TD>
      </TR>
      {expanded && (
        <TR>
          <TD />
          <TD colSpan={7}>
            <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
              {pr.items.map((it) => (
                <li key={it.id} className="flex justify-between gap-4 border-b border-dashed border-slate-100 pb-1.5 last:border-0 last:pb-0 dark:border-slate-800">
                  <span>{it.product.code} — {it.product.name}</span>
                  <span className="tabular-nums">
                    {formatNumber(it.qty)} × {formatRupiah(it.estPrice)} = <span className="font-medium text-slate-800 dark:text-slate-200">{formatRupiah((Number(it.qty) || 0) * (Number(it.estPrice) || 0))}</span>
                  </span>
                </li>
              ))}
            </ul>
          </TD>
          <TD />
        </TR>
      )}
    </>
  )
}
