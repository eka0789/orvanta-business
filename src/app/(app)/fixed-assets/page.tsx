'use client'

import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useCan } from '@/lib/session'
import { formatRupiah, formatDate, formatDateTime } from '@/lib/utils'
import { exportCsv } from '@/lib/export-csv'
import {
  Button, Card, CardHeader, PageHeader, ErrorState, EmptyState, StatCard,
  Table, THead, TH, TBody, TR, TD, Badge, Input, Select, Label, Field, TableSkeleton, Toolbar,
  statusLabel,
} from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { CalendarClock, Download, Plus } from 'lucide-react'

// ── Shapes (GET /fixed-assets) ──
interface FixedAsset {
  id: string
  code: string
  name: string
  category: string | null
  acquisitionDate: string
  cost: string
  salvageValue: string
  usefulLifeMonths: number
  accumulatedDepreciation: string
  status: string // ACTIVE | DISPOSED
  disposedAt: string | null
}
interface DepreciationRun {
  id: string
  year: number
  month: number
  status: string
  totalAmount: string
  postedAt: string
}
interface FixedAssetsData {
  assets: FixedAsset[]
  runs: DepreciationRun[]
}
interface NewAssetInput {
  code: string
  name: string
  category?: string
  acquisitionDate: string
  cost: number
  salvageValue: number
  usefulLifeMonths: number
}

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']

function periodKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`
}

function assetStatusLabel(status: string): string {
  return status === 'DISPOSED' ? 'Dihapuskan' : statusLabel(status)
}

export default function FixedAssetsPage() {
  const can = useCan()
  const [showAssetForm, setShowAssetForm] = useState(false)
  const [showDepCard, setShowDepCard] = useState(false)
  const [statusFilter, setStatusFilter] = useState('')

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['fixed-assets'],
    queryFn: () => api<FixedAssetsData>('/fixed-assets'),
  })

  const assets = useMemo(() => data?.assets ?? [], [data?.assets])
  const filteredAssets = useMemo(
    () => (statusFilter ? assets.filter((a) => a.status === statusFilter) : assets),
    [assets, statusFilter],
  )

  const totalCost = assets.reduce((a, x) => a + Number(x.cost), 0)
  const totalAccum = assets.reduce((a, x) => a + Number(x.accumulatedDepreciation), 0)
  const bookValue = assets
    .filter((x) => x.status === 'ACTIVE')
    .reduce((a, x) => a + Number(x.cost) - Number(x.accumulatedDepreciation), 0)

  const exportList = () => {
    if (!data) return
    exportCsv(
      'fixed-assets',
      ['Kode', 'Nama', 'Kategori', 'TglPerolehan', 'Cost', 'Akumulasi', 'NilaiBuku', 'UmurBln', 'Status'],
      filteredAssets.map((a) => [
        a.code,
        a.name,
        a.category ?? '',
        formatDate(a.acquisitionDate),
        Number(a.cost),
        Number(a.accumulatedDepreciation),
        Number(a.cost) - Number(a.accumulatedDepreciation),
        a.usefulLifeMonths,
        assetStatusLabel(a.status),
      ]),
    )
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Fixed Assets"
        description="Daftar aset tetap, depresiasi bulanan, dan nilai buku"
        action={(
          <>
            {can('finance.journal.post') && (
              <Button variant="outline" onClick={() => setShowDepCard((v) => !v)}>
                <CalendarClock className="h-4 w-4" /> Depresiasi Bulanan
              </Button>
            )}
            {can('finance.journal.create') && (
              <Button onClick={() => setShowAssetForm((v) => !v)}>
                <Plus className="h-4 w-4" /> Aset Baru
              </Button>
            )}
          </>
        )}
      />

      {showDepCard && can('finance.journal.post') && <DepreciationCard runs={data?.runs ?? []} onClose={() => setShowDepCard(false)} />}
      {showAssetForm && can('finance.journal.create') && <NewAssetForm onClose={() => setShowAssetForm(false)} />}

      <div className="grid gap-4 md:grid-cols-3">
        <StatCard label="Total Harga Perolehan" value={formatRupiah(totalCost)} sub={`${assets.length} aset`} />
        <StatCard label="Total Akumulasi Depresiasi" value={formatRupiah(totalAccum)} />
        <StatCard label="Nilai Buku (Aset Aktif)" value={formatRupiah(bookValue)} sub="Harga perolehan − akumulasi" />
      </div>

      <Card>
        <Toolbar>
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-44">
            <option value="">Semua status</option>
            <option value="ACTIVE">Aktif</option>
            <option value="DISPOSED">Dihapuskan</option>
          </Select>
          <Button variant="outline" onClick={exportList} disabled={!data || filteredAssets.length === 0}>
            <Download className="h-4 w-4" /> Ekspor CSV
          </Button>
        </Toolbar>

        {isLoading && (
          <Table minW={1150}>
            <THead>
              <TR><TH>Kode</TH><TH>Nama</TH><TH>Kategori</TH><TH>Tgl Perolehan</TH><TH className="text-right">Harga Perolehan</TH><TH className="text-right">Akumulasi Depresiasi</TH><TH className="text-right">Nilai Buku</TH><TH>Umur</TH><TH>Status</TH></TR>
            </THead>
            <TableSkeleton rows={6} cols={9} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (filteredAssets.length === 0
          ? (
            <EmptyState
              title={assets.length === 0 ? 'Belum ada aset tetap' : 'Tidak ada aset yang cocok dengan filter'}
              description="Tambahkan aset untuk mulai mencatat depresiasi bulanan."
            />
          )
          : (
            <Table minW={1150}>
              <THead>
                <TR>
                  <TH>Kode</TH><TH>Nama</TH><TH>Kategori</TH><TH>Tgl Perolehan</TH>
                  <TH className="text-right">Harga Perolehan</TH><TH className="text-right">Akumulasi Depresiasi</TH>
                  <TH className="text-right">Nilai Buku</TH><TH>Umur</TH><TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {filteredAssets.map((a) => (
                  <TR key={a.id}>
                    <TD className="font-medium text-slate-900 dark:text-slate-100">{a.code}</TD>
                    <TD className="max-w-[280px]"><span className="line-clamp-2" title={a.name}>{a.name}</span></TD>
                    <TD>{a.category ?? '—'}</TD>
                    <TD className="whitespace-nowrap">{formatDate(a.acquisitionDate)}</TD>
                    <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(a.cost)}</TD>
                    <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(a.accumulatedDepreciation)}</TD>
                    <TD className="whitespace-nowrap text-right font-medium tabular-nums">{formatRupiah(Number(a.cost) - Number(a.accumulatedDepreciation))}</TD>
                    <TD className="whitespace-nowrap">{a.usefulLifeMonths} bln</TD>
                    {/* DISPOSED tidak ada di STATUS_STYLES — pakai gaya rose yang sudah ada */}
                    <TD className="whitespace-nowrap"><Badge status={a.status === 'DISPOSED' ? 'CANCELLED' : a.status}>{assetStatusLabel(a.status)}</Badge></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          ))}
      </Card>
    </div>
  )
}

// ── Card depresiasi bulanan + riwayat runs ──
function DepreciationCard({ runs, onClose }: { runs: DepreciationRun[]; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const now = new Date()
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [year, setYear] = useState(String(now.getFullYear()))

  const mutation = useMutation({
    mutationFn: (input: { year: number; month: number }) =>
      api<DepreciationRun>('/fixed-assets', { method: 'PUT', body: JSON.stringify(input) }),
    onSuccess: (run) => {
      qc.invalidateQueries({ queryKey: ['fixed-assets'] })
      toast.success('Depresiasi diposting', `Total ${formatRupiah(run.totalAmount)} untuk periode ${periodKey(run.year, run.month)}`)
    },
    onError: (e) => toast.error('Gagal menjalankan depresiasi', e.message),
  })

  const yearNum = Number(year)
  const valid = year.trim() !== '' && Number.isInteger(yearNum) && yearNum >= 2000 && yearNum <= 2100

  const startRun = async () => {
    const answer = await confirm({
      title: `Jalankan depresiasi ${MONTHS[month - 1]} ${yearNum}?`,
      message: 'Jurnal depresiasi akan diposting otomatis untuk seluruh aset aktif. Proses ini idempoten per periode.',
      confirmLabel: 'Jalankan Depresiasi',
    })
    if (answer === null) return
    mutation.mutate({ year: yearNum, month })
  }

  return (
    <Card>
      <CardHeader
        title="Depresiasi Bulanan"
        subtitle="Posting jurnal depresiasi untuk satu periode (idempoten per bulan)"
        action={<Button variant="ghost" size="sm" onClick={onClose}>Tutup</Button>}
      />
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-44">
            <Label>Bulan</Label>
            <Select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((name, i) => (
                <option key={name} value={i + 1}>{name}</option>
              ))}
            </Select>
          </div>
          <div className="w-28">
            <Label>Tahun</Label>
            <Input type="number" min={2000} max={2100} value={year} onChange={(e) => setYear(e.target.value)} />
          </div>
          <Button disabled={!valid} loading={mutation.isPending} onClick={startRun}>
            Jalankan Depresiasi
          </Button>
        </div>

        {mutation.error && (
          <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-600 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400">
            {mutation.error.message}
          </p>
        )}

        <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
          <Label>Riwayat Depresiasi</Label>
          {runs.length === 0 ? (
            <p className="py-4 text-sm text-slate-500 dark:text-slate-400">Belum ada riwayat depresiasi.</p>
          ) : (
            <Table>
              <THead><TR><TH>Periode</TH><TH className="text-right">Total</TH><TH>Diposting</TH></TR></THead>
              <TBody>
                {runs.map((r) => (
                  <TR key={r.id}>
                    <TD className="font-medium text-slate-900 dark:text-slate-100">{periodKey(r.year, r.month)}</TD>
                    <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(r.totalAmount)}</TD>
                    <TD className="whitespace-nowrap">{formatDateTime(r.postedAt)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </div>
      </div>
    </Card>
  )
}

// ── Card aset baru ──
function NewAssetForm({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [category, setCategory] = useState('')
  const [acquisitionDate, setAcquisitionDate] = useState('')
  const [cost, setCost] = useState('')
  const [salvageValue, setSalvageValue] = useState('')
  const [usefulLifeMonths, setUsefulLifeMonths] = useState('')

  const costNum = Number(cost)
  const salvageNum = Number(salvageValue)
  const lifeNum = Number(usefulLifeMonths)
  const valid =
    code.trim().length >= 2 && name.trim().length >= 2 && acquisitionDate !== '' &&
    cost.trim() !== '' && Number.isFinite(costNum) && costNum > 0 &&
    Number.isFinite(salvageNum) && salvageNum >= 0 &&
    usefulLifeMonths.trim() !== '' && Number.isInteger(lifeNum) && lifeNum >= 1 && lifeNum <= 600

  const mutation = useMutation({
    mutationFn: (input: NewAssetInput) =>
      api<{ id: string; code: string }>('/fixed-assets', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (asset) => {
      qc.invalidateQueries({ queryKey: ['fixed-assets'] })
      toast.success('Aset tetap dibuat', asset.code)
      setCode('')
      setName('')
      setCategory('')
      setAcquisitionDate('')
      setCost('')
      setSalvageValue('')
      setUsefulLifeMonths('')
      onClose()
    },
    onError: (e) => toast.error('Gagal membuat aset', e.message),
  })

  const submit = () => {
    mutation.mutate({
      code: code.trim(),
      name: name.trim(),
      category: category.trim() || undefined,
      acquisitionDate,
      cost: costNum,
      salvageValue: salvageNum,
      usefulLifeMonths: lifeNum,
    })
  }

  return (
    <Card>
      <CardHeader
        title="Aset Baru"
        subtitle="Daftarkan aset tetap beserta parameter depresiasinya"
        action={<Button variant="ghost" size="sm" onClick={onClose}>Tutup</Button>}
      />
      <div className="space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Kode Aset">
            <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="FA-001" />
          </Field>
          <Field label="Nama Aset">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Laptop Lenovo ThinkPad" />
          </Field>
          <Field label="Kategori (opsional)">
            <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Elektronik / Kendaraan" />
          </Field>
          <Field label="Tanggal Perolehan">
            <Input type="date" value={acquisitionDate} onChange={(e) => setAcquisitionDate(e.target.value)} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Harga Perolehan">
            <Input type="number" min="0.01" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0" />
          </Field>
          <Field label="Nilai Sisa">
            <Input type="number" min="0" step="0.01" value={salvageValue} onChange={(e) => setSalvageValue(e.target.value)} placeholder="0" />
          </Field>
          <Field label="Umur Ekonomis (bulan)">
            <Input type="number" min="1" max="600" value={usefulLifeMonths} onChange={(e) => setUsefulLifeMonths(e.target.value)} placeholder="48" />
          </Field>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
          <Button disabled={!valid} loading={mutation.isPending} onClick={submit}>
            Simpan Aset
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
