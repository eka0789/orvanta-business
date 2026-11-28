'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Button, Card, CardHeader, PageHeader, Field, Input, Select, Textarea } from '@/components/ui'
import { useToast } from '@/components/toast'

interface MasterData {
  categories: { id: string; code: string; name: string }[]
  units: { id: string; code: string; name: string }[]
}

/** Envelope `ok` selalu true — 409/404 dikirim sebagai data berisi `error`. */
interface ProductCreateResult { id?: string; code?: string; name?: string; error?: string }

export default function NewProductPage() {
  const router = useRouter()
  const qc = useQueryClient()
  const toast = useToast()
  const { data: master } = useQuery({ queryKey: ['master'], queryFn: () => api<MasterData>('/master') })

  const [form, setForm] = useState({
    code: '', name: '', categoryId: '', baseUnitId: '', barcode: '', description: '',
    type: 'GOODS', minStock: '0', maxStock: '0', reorderPoint: '0', defaultPrice: '0',
  })
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (master && !form.baseUnitId) setForm((f) => ({ ...f, baseUnitId: master.units[0]?.id ?? '', categoryId: master.categories[0]?.id ?? '' }))
  }, [master, form.baseUnitId])

  const create = useMutation({
    mutationFn: () => api<ProductCreateResult>('/products', {
      method: 'POST',
      body: JSON.stringify({
        code: form.code.trim(), name: form.name.trim(),
        categoryId: form.categoryId || null, baseUnitId: form.baseUnitId,
        barcode: form.barcode.trim() || null, description: form.description.trim() || null,
        type: form.type, minStock: Number(form.minStock) || 0, maxStock: Number(form.maxStock) || 0,
        reorderPoint: Number(form.reorderPoint) || 0, defaultPrice: Number(form.defaultPrice) || 0,
      }),
    }),
    onSuccess: (res) => {
      if (res.error === 'CODE_EXISTS') {
        toast.error('Kode sudah dipakai', `Kode/SKU "${form.code.trim()}" sudah ada di master data.`)
        return
      }
      if (res.error === 'UNIT_NOT_FOUND') {
        toast.error('Satuan tidak valid', 'Satuan dasar tidak ditemukan; coba muat ulang halaman.')
        return
      }
      qc.invalidateQueries({ queryKey: ['products'] })
      toast.success('Produk dibuat', res.code ? `${res.code} — ${res.name ?? form.name.trim()}` : form.name.trim())
      router.push('/products')
    },
    onError: (e) => setError(e.message),
  })

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }))

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Produk Baru" description="Tambahkan produk barang atau jasa ke master data" />
      <Card>
        <CardHeader title="Informasi Produk" />
        <form
          className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2"
          onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate() }}
        >
          <Field label="Kode / SKU *">
            <Input value={form.code} onChange={(e) => set('code', e.target.value)} placeholder="mis. MI-GOR-85" required minLength={2} />
          </Field>
          <Field label="Nama Produk *">
            <Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="mis. Mie Instan Goreng 85g" required minLength={2} />
          </Field>
          <Field label="Kategori">
            <Select value={form.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
              <option value="">— Tanpa kategori —</option>
              {master?.categories.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
            </Select>
          </Field>
          <Field label="Satuan Dasar *">
            <Select value={form.baseUnitId} onChange={(e) => set('baseUnitId', e.target.value)} required>
              <option value="">— Pilih satuan —</option>
              {master?.units.map((u) => <option key={u.id} value={u.id}>{u.code} — {u.name}</option>)}
            </Select>
          </Field>
          <Field label="Jenis">
            <Select value={form.type} onChange={(e) => set('type', e.target.value)}>
              <option value="GOODS">Barang (berstok)</option>
              <option value="SERVICE">Jasa (non-stok)</option>
            </Select>
          </Field>
          <Field label="Barcode">
            <Input value={form.barcode} onChange={(e) => set('barcode', e.target.value)} placeholder="opsional" />
          </Field>
          <Field label="Harga Default (Rp) *">
            <Input type="number" min="0" step="100" value={form.defaultPrice} onChange={(e) => set('defaultPrice', e.target.value)} required />
          </Field>
          <Field label="Stok Minimum">
            <Input type="number" min="0" value={form.minStock} onChange={(e) => set('minStock', e.target.value)} />
          </Field>
          <Field label="Reorder Point">
            <Input type="number" min="0" value={form.reorderPoint} onChange={(e) => set('reorderPoint', e.target.value)} />
          </Field>
          <Field label="Stok Maksimum (0 = tanpa batas)">
            <Input type="number" min="0" value={form.maxStock} onChange={(e) => set('maxStock', e.target.value)} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Deskripsi">
              <Textarea value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Spesifikasi produk..." />
            </Field>
          </div>
          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:col-span-2 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => router.back()}>Batal</Button>
            <Button type="submit" loading={create.isPending}>Simpan Produk</Button>
          </div>
        </form>
      </Card>
    </div>
  )
}
