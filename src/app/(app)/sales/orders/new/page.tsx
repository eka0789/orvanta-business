'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, qs } from '@/lib/api'
import { formatRupiah } from '@/lib/utils'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { Button, Card, CardHeader, PageHeader, Field, Input, Select, Textarea, LoadingState, ErrorState } from '@/components/ui'
import { Plus, Trash2 } from 'lucide-react'

interface MasterData {
  customers: { id: string; code: string; name: string; paymentTermDays: number }[]
  warehouses: { id: string; code: string; name: string; branch: { code: string; name: string } }[]
}

interface ProductOption {
  id: string; code: string; name: string; defaultPrice: string
  baseUnit: { code: string }
}

interface LineItem {
  productId: string; qty: string; price: string; discountPercent: string; taxRatePercent: string
}

const emptyLine: LineItem = { productId: '', qty: '', price: '', discountPercent: '0', taxRatePercent: '11' }

/** Mirrors server computeItemTotals: qty*price*(1-disc%) → 2dp. */
function lineSubtotal(line: LineItem): number {
  const qty = Number(line.qty) || 0
  const price = Number(line.price) || 0
  const disc = Number(line.discountPercent) || 0
  const subtotal = qty * price * (1 - disc / 100)
  return Math.round(subtotal * 100) / 100
}

export default function NewSalesOrderPage() {
  const router = useRouter()
  const qc = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const { data: master, isLoading: masterLoading, error: masterError, refetch } = useQuery({ queryKey: ['master'], queryFn: () => api<MasterData>('/master') })
  const { data: productData } = useQuery({
    queryKey: ['products', 'goods-active'],
    queryFn: () => api<{ items: ProductOption[] }>(`/products${qs({ pageSize: 100, type: 'GOODS', status: 'ACTIVE' })}`),
  })

  const [customerId, setCustomerId] = useState('')
  const [warehouseId, setWarehouseId] = useState('')
  const [paymentType, setPaymentType] = useState('CREDIT')
  const [notes, setNotes] = useState('')
  const [items, setItems] = useState<LineItem[]>([{ ...emptyLine }])

  const products = productData?.items ?? []
  const subtotalSum = items.reduce((a, l) => a + lineSubtotal(l), 0)
  const ppnSum = items.reduce((a, l) => a + lineSubtotal(l) * ((Number(l.taxRatePercent) || 0) / 100), 0)
  const totalSum = subtotalSum + ppnSum

  const create = useMutation({
    mutationFn: () => api<{ id: string; code: string; status: string }>('/sales/orders', {
      method: 'POST',
      body: JSON.stringify({
        customerId,
        warehouseId,
        paymentType,
        notes: notes.trim() || null,
        items: items.map((l) => ({
          productId: l.productId,
          qty: Number(l.qty),
          price: Number(l.price),
          discountPercent: Number(l.discountPercent) || 0,
          taxRatePercent: Number(l.taxRatePercent) || 0,
        })),
      }),
    }),
    onSuccess: (so) => {
      qc.invalidateQueries({ queryKey: ['sales-orders'] })
      toast.success('Order dibuat', `${so.code} tersimpan sebagai DRAFT.`)
      router.push(`/sales/orders/${so.id}`)
    },
    onError: (e) => toast.error('Gagal membuat order', e.message),
  })

  const setLine = (index: number, patch: Partial<LineItem>) => {
    setItems((lines) => lines.map((l, i) => (i === index ? { ...l, ...patch } : l)))
  }

  const pickProduct = (index: number, productId: string) => {
    const product = products.find((p) => p.id === productId)
    setLine(index, { productId, price: product ? product.defaultPrice : '' })
  }

  const removeLine = async (index: number) => {
    const line = items[index]
    const hasData = !!line.productId || Number(line.qty) > 0 || Number(line.price) > 0
    if (hasData) {
      const ok = await confirm({
        title: 'Hapus baris item?',
        message: 'Data produk, qty, dan harga pada baris ini akan dibuang.',
        confirmLabel: 'Hapus Baris',
        danger: true,
      })
      if (ok === null) return
    }
    setItems((lines) => (lines.length > 1 ? lines.filter((_, j) => j !== index) : lines))
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!customerId || !warehouseId) { toast.error('Data belum lengkap', 'Pelanggan dan gudang wajib dipilih.'); return }
    const valid = items.every((l) => l.productId && Number(l.qty) > 0 && Number(l.price) >= 0)
    if (!valid || items.length === 0) { toast.error('Item belum valid', 'Setiap baris butuh produk, qty > 0, dan harga valid.'); return }
    create.mutate()
  }

  if (masterLoading) return <LoadingState label="Memuat data master..." />
  if (masterError || !master) return <ErrorState message={masterError?.message} onRetry={refetch} />

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Sales Order Baru" description="Buat order penjualan baru (status awal DRAFT)" />
      <form onSubmit={submit} className="space-y-6">
        <Card>
          <CardHeader title="Informasi Order" />
          <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
            <Field label="Pelanggan *">
              <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)} required>
                <option value="">— Pilih pelanggan —</option>
                {master.customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.code} — {c.name}{c.paymentTermDays > 0 ? ` (${c.paymentTermDays}h)` : ''}</option>
                ))}
              </Select>
            </Field>
            <Field label="Gudang *">
              <Select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} required>
                <option value="">— Pilih gudang —</option>
                {master.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.code} — {w.name} ({w.branch.code})</option>
                ))}
              </Select>
            </Field>
            <Field label="Tipe Pembayaran">
              <Select value={paymentType} onChange={(e) => setPaymentType(e.target.value)}>
                <option value="CASH">Tunai</option>
                <option value="CREDIT">Kredit</option>
              </Select>
            </Field>
            <div className="sm:col-span-2">
              <Field label="Catatan">
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Instruksi pengiriman, referensi PO, dll. (opsional)" />
              </Field>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Item Order"
            subtitle="Harga terisi otomatis dari harga default produk dan bisa diubah"
            action={(
              <Button type="button" variant="outline" size="sm" onClick={() => setItems((lines) => [...lines, { ...emptyLine }])}>
                <Plus className="h-3.5 w-3.5" /> Tambah Item
              </Button>
            )}
          />
          <div className="space-y-3 p-5">
            {items.map((line, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <Field label={`Produk #${i + 1} *`}>
                      <Select value={line.productId} onChange={(e) => pickProduct(i, e.target.value)} required>
                        <option value="">— Pilih produk —</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field label="Qty *">
                      <Input type="number" min="0" step="1" value={line.qty} onChange={(e) => setLine(i, { qty: e.target.value })} placeholder="0" required />
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field label="Harga (Rp) *">
                      <Input type="number" min="0" step="100" value={line.price} onChange={(e) => setLine(i, { price: e.target.value })} placeholder="0" required />
                    </Field>
                  </div>
                  <div className="sm:col-span-1">
                    <Field label="Disc %">
                      <Input type="number" min="0" max="100" step="0.01" value={line.discountPercent} onChange={(e) => setLine(i, { discountPercent: e.target.value })} />
                    </Field>
                  </div>
                  <div className="sm:col-span-1">
                    <Field label="Pajak %">
                      <Input type="number" min="0" max="100" step="0.01" value={line.taxRatePercent} onChange={(e) => setLine(i, { taxRatePercent: e.target.value })} />
                    </Field>
                  </div>
                  <div className="flex justify-end sm:col-span-1">
                    <Button
                      type="button" variant="ghost" size="icon" aria-label="Hapus baris"
                      onClick={() => void removeLine(i)}
                      disabled={items.length <= 1}
                    >
                      <Trash2 className="h-4 w-4 text-rose-500" />
                    </Button>
                  </div>
                </div>
                {line.productId && (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    Subtotal baris: <span className="font-medium tabular-nums text-slate-700 dark:text-slate-300">{formatRupiah(lineSubtotal(line))}</span>
                  </p>
                )}
              </div>
            ))}
          </div>
          <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-x-8 gap-y-2 border-t border-slate-200 bg-white/95 px-5 py-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
            <div className="text-right">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Subtotal</p>
              <p className="text-sm font-medium tabular-nums text-slate-800 dark:text-slate-200">{formatRupiah(subtotalSum)}</p>
            </div>
            <div className="text-right">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">PPN</p>
              <p className="text-sm font-medium tabular-nums text-slate-800 dark:text-slate-200">{formatRupiah(ppnSum)}</p>
            </div>
            <div className="text-right">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Total</p>
              <p className="text-base font-semibold tabular-nums text-slate-900 dark:text-white">{formatRupiah(totalSum)}</p>
            </div>
          </div>
        </Card>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => router.back()}>Batal</Button>
          <Button type="submit" loading={create.isPending}>Simpan Order</Button>
        </div>
      </form>
    </div>
  )
}
