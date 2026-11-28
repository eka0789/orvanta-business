'use client'

import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatNumber, formatDate } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { Button, Card, CardHeader, PageHeader, ErrorState, EmptyState, Field, Input, Select, Table, THead, TH, TBody, TR, TD, Badge, TableSkeleton, Pagination } from '@/components/ui'
import { useToast } from '@/components/toast'
import { Plus, Trash2 } from 'lucide-react'

interface AdjLineForm { productId: string; qtyChange: string; unitCost: string }

interface MasterWarehouses {
  warehouses: { id: string; code: string; name: string; branch: { name: string } | null }[]
}

interface ProductOption { id: string; code: string; name: string; baseUnit: { code: string } }

interface AdjustmentRow {
  id: string
  code: string
  reason: string
  status: string
  adjDate: string
  warehouse: { code: string; name: string }
  lines: { productId: string; qtyChange: string; product: { code: string; name: string } }[]
}

const ADJ_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  PENDING_APPROVAL: 'Menunggu Persetujuan',
  APPROVED: 'Disetujui',
  POSTED: 'Diposting',
  CANCELLED: 'Dibatalkan',
}

const emptyLine: AdjLineForm = { productId: '', qtyChange: '', unitCost: '' }

/** Signed qty display: + in green for inflow, − in red for outflow. */
function signedQty(value: string): { text: string; className: string } {
  const s = String(value)
  const n = Number(s)
  if (n > 0) return { text: `+${formatNumber(s)}`, className: 'text-emerald-600 dark:text-emerald-400' }
  if (n < 0) return { text: `−${formatNumber(s.slice(1))}`, className: 'text-rose-600 dark:text-rose-400' }
  return { text: formatNumber(s), className: '' }
}

export default function InventoryActionsPage() {
  const qc = useQueryClient()
  const can = useCan()
  const toast = useToast()
  const canOperate = can('inventory.operation')
  const canView = can('inventory.view')

  // form state
  const [warehouseId, setWarehouseId] = useState('')
  const [reason, setReason] = useState('')
  const [lines, setLines] = useState<AdjLineForm[]>([{ ...emptyLine }])
  const [error, setError] = useState<string | null>(null)
  const [successCode, setSuccessCode] = useState<string | null>(null)

  // history state
  const [histPage, setHistPage] = useState(1)

  const { data: master } = useQuery({ queryKey: ['master'], queryFn: () => api<MasterWarehouses>('/master') })
  const { data: productOptions } = useQuery({
    queryKey: ['products', 'goods-options'],
    queryFn: () => api<{ items: ProductOption[]; pagination: ApiPagination }>(`/products${qs({ pageSize: 100, type: 'GOODS' })}`),
  })

  const { data: history, isLoading: histLoading, error: histError, refetch: histRefetch } = useQuery({
    queryKey: ['adjustments', histPage],
    queryFn: () => api<{ items: AdjustmentRow[]; pagination: ApiPagination }>(`/inventory/adjustments${qs({ page: histPage, pageSize: 10 })}`),
    enabled: canView,
  })

  useEffect(() => {
    if (master && !warehouseId) setWarehouseId(master.warehouses[0]?.id ?? '')
  }, [master, warehouseId])

  const create = useMutation({
    mutationFn: (payload: { warehouseId: string; reason: string; lines: { productId: string; qtyChange: number; unitCost: number }[] }) =>
      api<{ id: string; code: string }>('/inventory/adjustments', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['adjustments'] })
      qc.invalidateQueries({ queryKey: ['balances'] })
      setHistPage(1)
    },
  })

  const setLine = (index: number, key: keyof AdjLineForm, value: string) =>
    setLines((ls) => ls.map((l, i) => (i === index ? { ...l, [key]: value } : l)))

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setSuccessCode(null)
    if (lines.some((l) => !l.productId || l.qtyChange === '' || Number.isNaN(Number(l.qtyChange)))) {
      setError('Setiap baris harus memilih produk dan mengisi perubahan qty.')
      return
    }
    try {
      const res = await create.mutateAsync({
        warehouseId,
        reason: reason.trim(),
        lines: lines.map((l) => ({
          productId: l.productId,
          qtyChange: Number(l.qtyChange),
          unitCost: Number(l.qtyChange) > 0 ? Number(l.unitCost) || 0 : 0,
        })),
      })
      setSuccessCode(res.code)
      setReason('')
      setLines([{ ...emptyLine }])
      toast.success('Adjustment terposting', `Penyesuaian ${res.code} berhasil diposting.`)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menyimpan penyesuaian stok.'
      setError(message)
      toast.error('Gagal menyimpan penyesuaian stok', message)
    }
  }

  return (
    <div>
      <PageHeader
        title="Penyesuaian Stok"
        description="Adjustment stok masuk/keluar dengan jurnal otomatis; riwayat bersifat immutabel"
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        {canOperate ? (
          <Card className="lg:col-span-2">
            <CardHeader title="Adjustment Baru" subtitle="Qty bertanda: positif masuk, negatif keluar" />
            <form className="grid grid-cols-1 gap-4 p-5" onSubmit={onSubmit}>
              <Field label="Gudang *">
                <Select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} required>
                  <option value="">— Pilih gudang —</option>
                  {master?.warehouses.map((w) => (
                    <option key={w.id} value={w.id}>{w.code} — {w.name}{w.branch ? ` (${w.branch.name})` : ''}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Alasan *">
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="mis. Stok opname bulanan" required minLength={3} maxLength={300} />
              </Field>

              <div className="space-y-3">
                {lines.map((l, i) => (
                  <div key={i} className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Baris {i + 1}</span>
                      <Button
                        type="button" variant="ghost" size="icon"
                        onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((_, idx) => idx !== i) : ls))}
                        disabled={lines.length === 1}
                        aria-label={`Hapus baris ${i + 1}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                    <Field label="Produk *">
                      <Select value={l.productId} onChange={(e) => setLine(i, 'productId', e.target.value)} required>
                        <option value="">— Pilih produk —</option>
                        {productOptions?.items.map((p) => (
                          <option key={p.id} value={p.id}>{p.code} — {p.name} ({p.baseUnit.code})</option>
                        ))}
                      </Select>
                    </Field>
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <Field label="Perubahan qty (+ masuk / − keluar) *">
                        <Input type="number" step="any" value={l.qtyChange} onChange={(e) => setLine(i, 'qtyChange', e.target.value)} placeholder="mis. 10 atau -3" required />
                      </Field>
                      {Number(l.qtyChange) > 0 && (
                        <Field label="Harga Satuan (Rp)">
                          <Input type="number" min="0" value={l.unitCost} onChange={(e) => setLine(i, 'unitCost', e.target.value)} placeholder="0" />
                        </Field>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setLines((ls) => [...ls, { ...emptyLine }])}>
                <Plus className="h-4 w-4" /> Tambah Baris
              </Button>

              {successCode && (
                <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                  Penyesuaian <span className="font-semibold">{successCode}</span> berhasil diposting.
                </p>
              )}
              {error && (
                <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>
              )}
              <div className="flex justify-end">
                <Button type="submit" loading={create.isPending}>Posting Adjustment</Button>
              </div>
            </form>
          </Card>
        ) : (
          <Card className="lg:col-span-2">
            <EmptyState
              title="Tidak memiliki izin"
              description="Anda memerlukan izin inventory.operation untuk membuat penyesuaian stok."
            />
          </Card>
        )}

        <Card className="lg:col-span-3">
          <CardHeader title="Riwayat Adjustment" subtitle="Dokumen yang sudah diposting tidak dapat diubah" />
          {!canView ? (
            <EmptyState
              title="Tidak memiliki izin"
              description="Anda memerlukan izin inventory.view untuk melihat riwayat adjustment."
            />
          ) : (
            <>
              {histLoading && (
                <Table>
                  <THead>
                    <TR>
                      <TH>Kode</TH><TH>Tanggal</TH><TH>Gudang</TH><TH>Alasan</TH><TH>Item</TH><TH>Status</TH>
                    </TR>
                  </THead>
                  <TableSkeleton rows={5} cols={6} />
                </Table>
              )}
              {histError && <ErrorState message={histError.message} onRetry={histRefetch} />}
              {history && (history.items.length === 0
                ? <EmptyState title="Belum ada adjustment" description="Riwayat penyesuaian stok akan muncul di sini." />
                : (
                  <>
                    <Table>
                      <THead>
                        <TR>
                          <TH>Kode</TH><TH>Tanggal</TH><TH>Gudang</TH><TH>Alasan</TH><TH>Item</TH><TH>Status</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {history.items.map((a) => (
                          <TR key={a.id}>
                            <TD className="font-medium text-slate-900 dark:text-slate-100">{a.code}</TD>
                            <TD className="whitespace-nowrap">{formatDate(a.adjDate)}</TD>
                            <TD>{a.warehouse.code} — {a.warehouse.name}</TD>
                            <TD className="max-w-52 truncate" title={a.reason}>{a.reason}</TD>
                            <TD>
                              <div className="flex flex-wrap gap-x-2">
                                {a.lines.map((l, i) => {
                                  const qty = signedQty(l.qtyChange)
                                  return (
                                    <span key={`${a.id}-${i}`} className={`whitespace-nowrap tabular-nums ${qty.className}`}>
                                      {l.product.code} {qty.text}
                                    </span>
                                  )
                                })}
                              </div>
                            </TD>
                            <TD><Badge status={a.status}>{ADJ_STATUS_LABELS[a.status] ?? a.status}</Badge></TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                    <Pagination
                      page={histPage}
                      pageSize={history.pagination.pageSize}
                      total={history.pagination.total}
                      onPageChange={setHistPage}
                    />
                  </>
                ))}
            </>
          )}
        </Card>
      </div>
    </div>
  )
}
