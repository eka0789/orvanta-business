'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Info, Plus, X } from 'lucide-react'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatNumber, formatDate } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { useToast } from '@/components/toast'
import {
  Button, Card, CardHeader, PageHeader, ErrorState, EmptyState, Input, Select, Field, Label,
  Table, THead, TH, TBody, TR, TD, Badge, Toolbar, Pagination, TableSkeleton, statusLabel,
} from '@/components/ui'

// ── Bentuk data API ──
interface OpnameLineRow {
  id: string
  productId: string
  systemQty: string
  countedQty: string
  diff: string
  product: { code: string; name: string }
}

interface OpnameRow {
  id: string
  code: string
  opnameDate: string
  status: string
  notes: string | null
  createdAt: string
  warehouse: { code: string; name: string }
  lines: OpnameLineRow[]
}

interface OpnameList { items: OpnameRow[]; pagination: ApiPagination }

interface BalanceRow {
  warehouseId: string
  productId: string
  qtyOnHand: string
  product: { code: string; name: string }
}
interface BalanceList { items: BalanceRow[]; pagination: ApiPagination }

interface WarehouseLite { id: string; code: string; name: string }
interface MasterData { warehouses: WarehouseLite[] }

interface PostOpnameResult { id: string; code: string; replayed: boolean }

/** Baris form opname: qty hitung fisik masih string input. */
interface OpnameFormRow {
  productId: string
  productCode: string
  productName: string
  systemQty: string
  counted: string
}

const AMOUNT_COLS = 'text-right tabular-nums'

function num(value: string | null | undefined): number {
  const n = Number(value)
  return Number.isNaN(n) ? 0 : n
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10)
}

export default function StockOpnamePage() {
  const can = useCan()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [showForm, setShowForm] = useState(false)

  const canView = can('inventory.view')
  const canOperate = can('inventory.operation')

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['opname', page],
    queryFn: () => api<OpnameList>(`/inventory/opname${qs({ page, pageSize: 10 })}`),
    enabled: canView,
  })

  if (!canView) return <ErrorState message="Anda tidak memiliki akses modul inventory" />

  return (
    <div>
      <PageHeader
        title="Stock Opname"
        description="Pelaporan hasil hitung fisik stok gudang (FR-007) — selisih otomatis menjadi adjustment ledger"
        action={canOperate ? (
          <Button onClick={() => setShowForm((v) => !v)}>
            {showForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />} Opname Baru
          </Button>
        ) : undefined}
      />

      {canOperate && showForm && (
        <NewOpnameForm
          onClose={() => setShowForm(false)}
          onPosted={() => {
            void qc.invalidateQueries({ queryKey: ['opname'] })
            void qc.invalidateQueries({ queryKey: ['opname-balances'] })
          }}
        />
      )}

      <Card>
        <Toolbar>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Riwayat opname — dokumen langsung berstatus <Badge status="POSTED">{statusLabel('POSTED')}</Badge> setelah dibuat.
          </p>
        </Toolbar>

        {isLoading && (
          <Table>
            <THead>
              <TR><TH></TH><TH>Kode</TH><TH>Tanggal</TH><TH>Gudang</TH><TH className="text-right">Item</TH><TH className="text-right">Selisih</TH><TH>Status</TH><TH>Catatan</TH></TR>
            </THead>
            <TableSkeleton rows={6} cols={8} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? (
            <EmptyState
              title="Belum ada stock opname"
              description="Buat dokumen opname untuk mencocokkan stok fisik dengan catatan sistem."
              action={canOperate ? <Button size="sm" onClick={() => setShowForm(true)}><Plus className="h-3.5 w-3.5" /> Opname Baru</Button> : undefined}
            />
          )
          : (
            <>
              <Table>
                <THead>
                  <TR>
                    <TH className="w-8"></TH>
                    <TH>Kode</TH><TH>Tanggal</TH><TH>Gudang</TH>
                    <TH className="text-right">Item</TH><TH className="text-right">Selisih</TH>
                    <TH>Status</TH><TH>Catatan</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.items.map((row) => (
                    <OpnameRowView key={row.id} row={row} />
                  ))}
                </TBody>
              </Table>
              <Pagination page={data.pagination.page} pageSize={data.pagination.pageSize} total={data.pagination.total} onPageChange={setPage} />
            </>
          ))}
      </Card>
    </div>
  )
}

/** Baris list opname dengan expandable detail per line (produk, system, hitung, selisih). */
function OpnameRowView({ row }: { row: OpnameRow }) {
  const [open, setOpen] = useState(false)
  const changed = row.lines.filter((l) => num(l.diff) !== 0)

  return (
    <>
      <TR>
        <TD>
          <button
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
            onClick={() => setOpen((v) => !v)}
            aria-label={open ? 'Tutup detail baris opname' : 'Lihat detail baris opname'}
          >
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </TD>
        <TD className="font-medium text-slate-900 dark:text-slate-100">{row.code}</TD>
        <TD>{formatDate(row.opnameDate)}</TD>
        <TD>{row.warehouse.code} · {row.warehouse.name}</TD>
        <TD className={AMOUNT_COLS}>{row.lines.length}</TD>
        <TD className={AMOUNT_COLS}>
          {changed.length === 0
            ? <span className="text-slate-400">—</span>
            : <span className="text-amber-600 dark:text-amber-400">{changed.length} item</span>}
        </TD>
        <TD><Badge status={row.status}>{statusLabel(row.status)}</Badge></TD>
        <TD className="max-w-48 truncate text-slate-500 dark:text-slate-400">{row.notes ?? '—'}</TD>
      </TR>
      {open && (
        <TR>
          <TD colSpan={8} className="bg-slate-50/70 dark:bg-slate-800/40">
            <Table className="min-w-[520px]">
              <THead>
                <TR><TH>Produk</TH><TH className={AMOUNT_COLS}>System Qty</TH><TH className={AMOUNT_COLS}>Hitung Fisik</TH><TH className={AMOUNT_COLS}>Selisih</TH></TR>
              </THead>
              <TBody>
                {row.lines.map((l) => {
                  const diff = num(l.diff)
                  return (
                    <TR key={l.id}>
                      <TD className="font-medium text-slate-800 dark:text-slate-200">{l.product.code} · {l.product.name}</TD>
                      <TD className={AMOUNT_COLS}>{formatNumber(l.systemQty)}</TD>
                      <TD className={AMOUNT_COLS}>{formatNumber(l.countedQty)}</TD>
                      <TD className={AMOUNT_COLS}>
                        {diff === 0
                          ? <span className="text-slate-400">0</span>
                          : <span className={diff > 0 ? 'font-medium text-emerald-600 dark:text-emerald-400' : 'font-medium text-rose-600 dark:text-rose-400'}>
                              {diff > 0 ? '+' : ''}{formatNumber(l.diff)}
                            </span>}
                      </TD>
                    </TR>
                  )
                })}
              </TBody>
            </Table>
            <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Dibuat {formatDate(row.createdAt)}</p>
          </TD>
        </TR>
      )}
    </>
  )
}

/** Form opname baru: pilih gudang → baris produk otomatis dari saldo stok → isi qty hitung fisik. */
function NewOpnameForm({ onClose, onPosted }: { onClose: () => void; onPosted: () => void }) {
  const toast = useToast()
  const [warehouseId, setWarehouseId] = useState('')
  const [opnameDate, setOpnameDate] = useState(todayISO())
  const [notes, setNotes] = useState('')
  const [overrides, setOverrides] = useState<Record<string, string>>({})

  const { data: master } = useQuery({
    queryKey: ['master'],
    queryFn: () => api<MasterData>('/master'),
  })

  const { data: balances, isLoading: balancesLoading, error: balancesError, refetch: balancesRefetch } = useQuery({
    queryKey: ['opname-balances', warehouseId],
    queryFn: () => api<BalanceList>(`/inventory/balances${qs({ warehouseId, pageSize: 100 })}`),
    enabled: !!warehouseId,
  })

  // Baris form turunan dari saldo stok; qty hitung default = system qty, override disimpan per produk
  const rows: OpnameFormRow[] = (balances?.items ?? []).map((b) => ({
    productId: b.productId,
    productCode: b.product.code,
    productName: b.product.name,
    systemQty: b.qtyOnHand,
    counted: overrides[b.productId] ?? String(num(b.qtyOnHand)),
  }))

  const changedRows = rows.filter((r) => {
    const counted = num(r.counted)
    return counted >= 0 && counted !== num(r.systemQty)
  })

  const setCounted = (productId: string, value: string) =>
    setOverrides((prev) => ({ ...prev, [productId]: value }))

  const post = useMutation({
    mutationFn: (payload: { warehouseId: string; opnameDate: string; notes?: string; lines: { productId: string; countedQty: number }[] }) =>
      api<PostOpnameResult>('/inventory/opname', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: (res) => {
      toast.success('Opname terposting', `Dokumen ${res.code} berhasil diposting — adjustment & jurnal penyesuaian dibuat otomatis.`)
      setOverrides({})
      setNotes('')
      onPosted()
    },
    onError: (e) => toast.error('Gagal memposting opname', e.message),
  })

  const submit = () => {
    if (!warehouseId) { toast.error('Gudang wajib dipilih'); return }
    if (!opnameDate) { toast.error('Tanggal opname wajib diisi'); return }
    if (changedRows.length === 0) {
      toast.error('Tidak ada selisih', 'Semua qty hitung fisik sama dengan system qty — tidak ada yang perlu diposting.')
      return
    }
    for (const r of changedRows) {
      const n = Number(r.counted)
      if (r.counted.trim() === '' || Number.isNaN(n) || n < 0) {
        toast.error('Qty hitung tidak valid', `Periksa qty hitung fisik untuk ${r.productCode}.`)
        return
      }
    }
    post.mutate({
      warehouseId,
      opnameDate,
      notes: notes.trim() || undefined,
      lines: changedRows.map((r) => ({ productId: r.productId, countedQty: Number(r.counted) })),
    })
  }

  return (
    <Card className="mb-6">
      <CardHeader
        title="Opname Baru"
        subtitle="Hitung fisik per gudang; hanya baris dengan selisih yang dikirim ke server"
        action={<Button size="sm" variant="ghost" onClick={onClose}><X className="h-4 w-4" /> Tutup</Button>}
      />

      <div className="flex items-start gap-2 border-b border-slate-100 bg-indigo-50/60 px-5 py-3 text-sm text-indigo-800 dark:border-slate-800 dark:bg-indigo-950/40 dark:text-indigo-200">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        <p>Posting opname membuat adjustment + jurnal penyesuaian otomatis.</p>
      </div>

      <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Gudang *">
          <Select value={warehouseId} onChange={(e) => { setWarehouseId(e.target.value); setOverrides({}) }}>
            <option value="">— Pilih gudang —</option>
            {(master?.warehouses ?? []).map((w) => (
              <option key={w.id} value={w.id}>{w.code} · {w.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Tanggal Opname *">
          <Input type="date" value={opnameDate} onChange={(e) => setOpnameDate(e.target.value)} />
        </Field>
        <Field label="Catatan">
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Mis. opname akhir bulan" />
        </Field>
        <div className="flex items-end">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {warehouseId
              ? changedRows.length > 0
                ? <span className="font-medium text-amber-600 dark:text-amber-400">{changedRows.length} baris berbeda dari system qty.</span>
                : 'Semua qty hitung sama dengan system qty.'
              : 'Pilih gudang untuk memuat daftar produk.'}
          </p>
        </div>
      </div>

      {balancesError && <div className="px-5 pb-4"><ErrorState message={balancesError.message} onRetry={balancesRefetch} /></div>}
      {warehouseId && balancesLoading && (
        <div className="px-5 pb-5">
          <Table>
            <THead><TR><TH>Produk</TH><TH className={AMOUNT_COLS}>System Qty</TH><TH className={AMOUNT_COLS}>Counted Qty</TH><TH className={AMOUNT_COLS}>Selisih</TH></TR></THead>
            <TableSkeleton rows={5} cols={4} />
          </Table>
        </div>
      )}
      {warehouseId && balances && (rows.length === 0
        ? <div className="px-5 pb-5"><EmptyState title="Belum ada saldo stok" description="Gudang ini belum memiliki saldo stok produk." /></div>
        : (
          <div className="max-h-96 overflow-y-auto px-5 pb-5">
            <Table className="min-w-[560px]">
              <THead>
                <TR>
                  <TH>Produk</TH>
                  <TH className={AMOUNT_COLS}>System Qty</TH>
                  <TH className="w-36 text-right">Counted Qty</TH>
                  <TH className={AMOUNT_COLS}>Selisih</TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((r) => {
                  const counted = num(r.counted)
                  const valid = r.counted.trim() !== '' && !Number.isNaN(Number(r.counted)) && counted >= 0
                  const diff = valid ? counted - num(r.systemQty) : null
                  return (
                    <TR key={r.productId}>
                      <TD>
                        <span className="font-medium text-slate-800 dark:text-slate-200">{r.productCode}</span>
                        <span className="block text-xs text-slate-500 dark:text-slate-400">{r.productName}</span>
                      </TD>
                      <TD className={AMOUNT_COLS}>{formatNumber(r.systemQty)}</TD>
                      <TD>
                        <Input
                          type="number"
                          min={0}
                          step="any"
                          className="w-32 text-right"
                          value={r.counted}
                          onChange={(e) => setCounted(r.productId, e.target.value)}
                          aria-label={`Qty hitung fisik ${r.productCode}`}
                        />
                      </TD>
                      <TD className={AMOUNT_COLS}>
                        {diff === null
                          ? <span className="text-slate-400">—</span>
                          : diff === 0
                            ? <span className="text-slate-400">0</span>
                            : <span className={diff > 0 ? 'font-medium text-emerald-600 dark:text-emerald-400' : 'font-medium text-rose-600 dark:text-rose-400'}>
                                {diff > 0 ? '+' : ''}{formatNumber(String(diff))}
                              </span>}
                      </TD>
                    </TR>
                  )
                })}
              </TBody>
            </Table>
          </div>
        ))}

      <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-4 dark:border-slate-800">
        <Button variant="outline" onClick={onClose}>Batal</Button>
        <Button loading={post.isPending} disabled={!warehouseId} onClick={submit}>
          Posting Opname
        </Button>
      </div>
      <div className="px-5 pb-4">
        <Label className="mb-0 text-[11px]">
          Hanya baris dengan selisih yang dikirim; produk tanpa saldo stok dianggap system qty 0.
        </Label>
      </div>
    </Card>
  )
}
