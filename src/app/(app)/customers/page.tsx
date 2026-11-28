'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { formatRupiah } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { Button, Card, CardHeader, PageHeader, LoadingState, ErrorState, EmptyState, Table, THead, TH, TBody, TR, TD, Field, Input } from '@/components/ui'
import { Plus, X } from 'lucide-react'

interface CustomerRow {
  id: string
  code: string
  name: string
  city: string | null
  phone: string | null
  email: string | null
  creditLimit: string
  paymentTermDays: number
}

interface MasterData {
  customers: CustomerRow[]
}

const emptyForm = { code: '', name: '', city: '', phone: '', email: '', creditLimit: '0', paymentTermDays: '0' }

export default function CustomersPage() {
  const qc = useQueryClient()
  const can = useCan()
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [error, setError] = useState<string | null>(null)

  const { data, isLoading, error: loadError, refetch } = useQuery({
    queryKey: ['master'],
    queryFn: () => api<MasterData>('/master'),
  })

  const create = useMutation({
    mutationFn: () => api('/master', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'customer',
        code: form.code.trim(),
        name: form.name.trim(),
        city: form.city.trim() || null,
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        creditLimit: Number(form.creditLimit) || 0,
        paymentTermDays: Number(form.paymentTermDays) || 0,
      }),
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['master'] })
      setForm(emptyForm)
      setShowForm(false)
    },
    onError: (e) => setError(e.message),
  })

  const set = (k: keyof typeof emptyForm, v: string) => setForm((f) => ({ ...f, [k]: v }))

  return (
    <div>
      <PageHeader
        title="Customers"
        description="Master data pelanggan, limit kredit, dan termin pembayaran"
        action={can('sales.order.create') && (
          <Button onClick={() => { setShowForm(!showForm); setError(null) }}>
            <Plus className="h-4 w-4" /> Pelanggan Baru
          </Button>
        )}
      />

      {showForm && (
        <Card className="mb-6">
          <CardHeader
            title="Pelanggan Baru"
            subtitle="Tambahkan pelanggan ke master data"
            action={<Button variant="ghost" size="icon" onClick={() => setShowForm(false)} aria-label="Tutup formulir"><X className="h-4 w-4" /></Button>}
          />
          <form
            className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2"
            onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate() }}
          >
            <Field label="Kode *">
              <Input value={form.code} onChange={(e) => set('code', e.target.value)} placeholder="mis. CUS-001" required minLength={2} maxLength={30} />
            </Field>
            <Field label="Nama Pelanggan *">
              <Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="mis. Toko Berkah Jaya" required minLength={2} />
            </Field>
            <Field label="Kota">
              <Input value={form.city} onChange={(e) => set('city', e.target.value)} placeholder="mis. Surabaya" />
            </Field>
            <Field label="Telepon">
              <Input value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="mis. 0812-3456-7890" />
            </Field>
            <Field label="Email">
              <Input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="opsional" />
            </Field>
            <Field label="Credit Limit (Rp)">
              <Input type="number" min="0" value={form.creditLimit} onChange={(e) => set('creditLimit', e.target.value)} required />
            </Field>
            <Field label="Termin Pembayaran (hari)">
              <Input type="number" min="0" max="365" value={form.paymentTermDays} onChange={(e) => set('paymentTermDays', e.target.value)} required />
            </Field>
            {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:col-span-2 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Batal</Button>
              <Button type="submit" loading={create.isPending}>Simpan Pelanggan</Button>
            </div>
          </form>
        </Card>
      )}

      <Card>
        {isLoading && <LoadingState />}
        {loadError && <ErrorState message={loadError.message} onRetry={refetch} />}
        {data && (data.customers.length === 0
          ? (
            <EmptyState
              title="Belum ada pelanggan"
              description="Tambahkan pelanggan pertama Anda untuk mulai membuat sales order."
              action={can('sales.order.create') && (
                <Button size="sm" onClick={() => { setShowForm(true); setError(null) }}><Plus className="h-4 w-4" /> Tambah Pelanggan</Button>
              )}
            />
          )
          : (
            <Table>
              <THead>
                <TR>
                  <TH>Kode</TH><TH>Nama</TH><TH>Kota</TH><TH>Telepon</TH>
                  <TH className="text-right">Credit Limit</TH><TH className="text-right">Term</TH>
                </TR>
              </THead>
              <TBody>
                {data.customers.map((c) => (
                  <TR key={c.id}>
                    <TD className="font-medium text-slate-900 dark:text-slate-100">{c.code}</TD>
                    <TD className="max-w-[280px]"><span className="line-clamp-2" title={c.name}>{c.name}</span></TD>
                    <TD>{c.city ?? '—'}</TD>
                    <TD>{c.phone ?? '—'}</TD>
                    <TD className="whitespace-nowrap text-right tabular-nums">{formatRupiah(c.creditLimit)}</TD>
                    <TD className="whitespace-nowrap text-right tabular-nums">{c.paymentTermDays} hari</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          ))}
      </Card>
    </div>
  )
}
