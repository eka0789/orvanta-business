'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useCan } from '@/lib/session'
import { Button, Card, CardHeader, PageHeader, LoadingState, ErrorState, EmptyState, Table, THead, TH, TBody, TR, TD, Field, Input } from '@/components/ui'
import { Plus, X } from 'lucide-react'

interface SupplierRow {
  id: string
  code: string
  name: string
  phone: string | null
  email: string | null
  paymentTermDays: number
}

interface MasterData {
  suppliers: SupplierRow[]
}

const emptyForm = { code: '', name: '', phone: '', email: '', paymentTermDays: '0' }

export default function SuppliersPage() {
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
        kind: 'supplier',
        code: form.code.trim(),
        name: form.name.trim(),
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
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
        title="Suppliers"
        description="Master data pemasok dan termin pembayaran"
        action={can('purchasing.order.create') && (
          <Button onClick={() => { setShowForm(!showForm); setError(null) }}>
            <Plus className="h-4 w-4" /> Pemasok Baru
          </Button>
        )}
      />

      {showForm && (
        <Card className="mb-6">
          <CardHeader
            title="Pemasok Baru"
            subtitle="Tambahkan pemasok ke master data"
            action={<Button variant="ghost" size="icon" onClick={() => setShowForm(false)} aria-label="Tutup formulir"><X className="h-4 w-4" /></Button>}
          />
          <form
            className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2"
            onSubmit={(e) => { e.preventDefault(); setError(null); create.mutate() }}
          >
            <Field label="Kode *">
              <Input value={form.code} onChange={(e) => set('code', e.target.value)} placeholder="mis. SUP-001" required minLength={2} maxLength={30} />
            </Field>
            <Field label="Nama Pemasok *">
              <Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="mis. PT Sumber Makmur" required minLength={2} />
            </Field>
            <Field label="Telepon">
              <Input value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="mis. 0812-3456-7890" />
            </Field>
            <Field label="Email">
              <Input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="opsional" />
            </Field>
            <Field label="Termin Pembayaran (hari)">
              <Input type="number" min="0" max="365" value={form.paymentTermDays} onChange={(e) => set('paymentTermDays', e.target.value)} required />
            </Field>
            {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:col-span-2 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Batal</Button>
              <Button type="submit" loading={create.isPending}>Simpan Pemasok</Button>
            </div>
          </form>
        </Card>
      )}

      <Card>
        {isLoading && <LoadingState />}
        {loadError && <ErrorState message={loadError.message} onRetry={refetch} />}
        {data && (data.suppliers.length === 0
          ? (
            <EmptyState
              title="Belum ada pemasok"
              description="Tambahkan pemasok pertama Anda untuk mulai melakukan pembelian."
              action={can('purchasing.order.create') && (
                <Button size="sm" onClick={() => { setShowForm(true); setError(null) }}><Plus className="h-4 w-4" /> Tambah Pemasok</Button>
              )}
            />
          )
          : (
            <Table>
              <THead>
                <TR>
                  <TH>Kode</TH><TH>Nama</TH><TH>Telepon</TH><TH>Email</TH>
                  <TH className="text-right">Term</TH>
                </TR>
              </THead>
              <TBody>
                {data.suppliers.map((s) => (
                  <TR key={s.id}>
                    <TD className="font-medium text-slate-900 dark:text-slate-100">{s.code}</TD>
                    <TD>{s.name}</TD>
                    <TD>{s.phone ?? '—'}</TD>
                    <TD>{s.email ?? '—'}</TD>
                    <TD className="text-right tabular-nums">{s.paymentTermDays} hari</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          ))}
      </Card>
    </div>
  )
}
