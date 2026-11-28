'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, type Pagination } from '@/lib/api'
import { formatRupiah } from '@/lib/utils'
import { Button, Card, CardHeader, PageHeader, Field, Input, Select, Textarea } from '@/components/ui'
import { useToast } from '@/components/toast'
import { Plus, Trash2 } from 'lucide-react'

interface MasterData {
  suppliers: { id: string; code: string; name: string }[]
  warehouses: { id: string; code: string; name: string }[]
}

interface ProductOption { id: string; code: string; name: string }

interface ItemForm { productId: string; qty: string; price: string; discountPercent: string; taxRatePercent: string }

function emptyItem(): ItemForm {
  return { productId: '', qty: '1', price: '0', discountPercent: '0', taxRatePercent: '11' }
}

/** Mirrors server computeItemTotals: subtotal = qty*price*(1-disc%), tax = subtotal*taxRate%. */
function lineSubtotal(it: ItemForm): number {
  const gross = (Number(it.qty) || 0) * (Number(it.price) || 0)
  return gross * (1 - (Number(it.discountPercent) || 0) / 100)
}

function lineTax(it: ItemForm): number {
  return lineSubtotal(it) * ((Number(it.taxRatePercent) || 0) / 100)
}

export default function NewPurchaseOrderPage() {
  const router = useRouter()
  const qc = useQueryClient()
  const toast = useToast()

  const { data: master } = useQuery({ queryKey: ['master'], queryFn: () => api<MasterData>('/master') })
  const { data: productOpts } = useQuery({
    queryKey: ['products', 'goods-active'],
    queryFn: () => api<{ items: ProductOption[]; pagination: Pagination }>('/products?pageSize=100&type=GOODS&status=ACTIVE'),
  })

  const [supplierId, setSupplierId] = useState('')
  const [warehouseId, setWarehouseId] = useState('')
  const [expectedDate, setExpectedDate] = useState('')
  const [notes, setNotes] = useState('')
  const [items, setItems] = useState<ItemForm[]>([emptyItem()])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (master && !supplierId) setSupplierId(master.suppliers[0]?.id ?? '')
    if (master && !warehouseId) setWarehouseId(master.warehouses[0]?.id ?? '')
  }, [master, supplierId, warehouseId])

  const create = useMutation({
    mutationFn: () => api<{ id: string; code: string }>('/purchases/orders', {
      method: 'POST',
      body: JSON.stringify({
        supplierId,
        warehouseId,
        expectedDate: expectedDate || null,
        notes: notes.trim() || null,
        items: items.map((i) => ({
          productId: i.productId,
          qty: Number(i.qty) || 0,
          price: Number(i.price) || 0,
          discountPercent: Number(i.discountPercent) || 0,
          taxRatePercent: Number(i.taxRatePercent) || 0,
        })),
      }),
    }),
    onSuccess: (po) => {
      qc.invalidateQueries({ queryKey: ['purchase-orders'] })
      toast.success('PO dibuat', `Purchase order ${po.code} berhasil dibuat.`)
      router.push(`/purchases/orders/${po.id}`)
    },
    onError: (e) => toast.error('Gagal', e.message),
  })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!supplierId) { setError('Pilih supplier terlebih dahulu.'); return }
    if (!warehouseId) { setError('Pilih gudang terlebih dahulu.'); return }
    if (items.some((i) => !i.productId || Number(i.qty) <= 0)) {
      setError('Lengkapi produk dan qty (> 0) pada setiap baris item.')
      return
    }
    create.mutate()
  }

  const setItem = (idx: number, patch: Partial<ItemForm>) =>
    setItems((m) => m.map((it, i) => (i === idx ? { ...it, ...patch } : it)))

  const subtotalSum = items.reduce((a, it) => a + lineSubtotal(it), 0)
  const taxSum = items.reduce((a, it) => a + lineTax(it), 0)
  const grandTotal = subtotalSum + taxSum

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Purchase Order Baru" description="Buat order pembelian ke supplier" />
      <Card>
        <CardHeader title="Informasi Order" />
        <form className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2" onSubmit={submit}>
          <Field label="Supplier *">
            <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required>
              <option value="">— Pilih supplier —</option>
              {master?.suppliers.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
            </Select>
          </Field>
          <Field label="Gudang Tujuan *">
            <Select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} required>
              <option value="">— Pilih gudang —</option>
              {master?.warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
            </Select>
          </Field>
          <Field label="Tanggal Target Terima">
            <Input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Catatan">
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Instruksi pembelian (opsional)..." />
            </Field>
          </div>

          <div className="sm:col-span-2">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Item Order</p>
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
                  <div className="w-24">
                    <Field label={idx === 0 ? 'Qty *' : ''}>
                      <Input type="number" min="0" step="any" value={it.qty} onChange={(e) => setItem(idx, { qty: e.target.value })} />
                    </Field>
                  </div>
                  <div className="w-32">
                    <Field label={idx === 0 ? 'Harga (Rp)' : ''}>
                      <Input type="number" min="0" step="any" value={it.price} onChange={(e) => setItem(idx, { price: e.target.value })} />
                    </Field>
                  </div>
                  <div className="w-24">
                    <Field label={idx === 0 ? 'Disc %' : ''}>
                      <Input type="number" min="0" max="100" step="any" value={it.discountPercent} onChange={(e) => setItem(idx, { discountPercent: e.target.value })} />
                    </Field>
                  </div>
                  <div className="w-24">
                    <Field label={idx === 0 ? 'Pajak %' : ''}>
                      <Input type="number" min="0" max="100" step="any" value={it.taxRatePercent} onChange={(e) => setItem(idx, { taxRatePercent: e.target.value })} />
                    </Field>
                  </div>
                  <div className="w-32 text-right">
                    <p className="mb-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">{idx === 0 ? 'Subtotal' : '\u00A0'}</p>
                    <p className="text-sm tabular-nums text-slate-700 dark:text-slate-300">{formatRupiah(lineSubtotal(it))}</p>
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
          </div>

          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:col-span-2 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
          <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-wrap items-center justify-between gap-4 rounded-b-xl border-t border-slate-200 bg-white/95 px-5 py-3.5 backdrop-blur sm:col-span-2 dark:border-slate-700 dark:bg-slate-900/95">
            <div className="space-y-0.5 text-sm">
              <div className="flex gap-6 text-slate-500 dark:text-slate-400">
                <span>Subtotal: <span className="tabular-nums text-slate-700 dark:text-slate-300">{formatRupiah(subtotalSum)}</span></span>
                <span>PPN: <span className="tabular-nums text-slate-700 dark:text-slate-300">{formatRupiah(taxSum)}</span></span>
              </div>
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                Total: <span className="text-base tabular-nums">{formatRupiah(grandTotal)}</span>
              </p>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => router.back()}>Batal</Button>
              <Button type="submit" loading={create.isPending}>Simpan PO</Button>
            </div>
          </div>
        </form>
      </Card>
    </div>
  )
}
