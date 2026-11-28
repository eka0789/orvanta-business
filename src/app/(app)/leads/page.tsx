'use client'

import { useState, type FormEvent } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api, type Pagination as ApiPagination } from '@/lib/api'
import { useToast } from '@/components/toast'
import { useCan } from '@/lib/session'
import { Button, Card, CardHeader, PageHeader, ErrorState, LoadingState, Input, Select, Textarea, Field, Badge } from '@/components/ui'
import { Plus, Search, X, Users } from 'lucide-react'

interface LeadRow {
  id: string
  name: string
  company: string | null
  email: string | null
  phone: string | null
  source: string | null
  status: string
  notes: string | null
  convertedCustomerId: string | null
  convertedCustomer: { id: string; code: string; name: string } | null
  updatedAt: string
}

const PIPELINE: { status: string; label: string; dot: string }[] = [
  { status: 'NEW', label: 'Baru', dot: 'bg-slate-400' },
  { status: 'CONTACTED', label: 'Dihubungi', dot: 'bg-blue-500' },
  { status: 'QUALIFIED', label: 'Kualifikasi', dot: 'bg-indigo-500' },
  { status: 'PROPOSAL', label: 'Proposal', dot: 'bg-amber-500' },
  { status: 'WON', label: 'Menang', dot: 'bg-emerald-500' },
  { status: 'LOST', label: 'Hilang', dot: 'bg-rose-500' },
]

const SOURCE_OPTIONS: Record<string, string> = {
  WEBSITE: 'Website',
  REFERRAL: 'Referensi',
  EVENT: 'Event',
  OUTREACH: 'Outreach',
}

const emptyForm = { name: '', company: '', email: '', phone: '', source: '', notes: '' }

export default function LeadsPage() {
  const can = useCan()
  const toast = useToast()
  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState(emptyForm)

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['leads', search],
    queryFn: () => api<{ items: LeadRow[]; pagination: ApiPagination }>(
      `/leads${search ? `?pageSize=200&search=${encodeURIComponent(search)}` : '?pageSize=200'}`,
    ),
  })

  const byStatus = new Map<string, LeadRow[]>(PIPELINE.map((p) => [p.status, []]))
  for (const lead of data?.items ?? []) {
    const arr = byStatus.get(lead.status)
    if (arr) arr.push(lead)
    else byStatus.set(lead.status, [lead])
  }

  const create = useMutation({
    mutationFn: () => api<LeadRow>('/leads', {
      method: 'POST',
      body: JSON.stringify({
        name: form.name.trim(),
        company: form.company.trim() || null,
        email: form.email.trim() || null,
        phone: form.phone.trim() || null,
        source: form.source || null,
        notes: form.notes.trim() || null,
      }),
    }),
    onSuccess: (lead) => {
      qc.invalidateQueries({ queryKey: ['leads'] })
      toast.success('Lead dibuat', `${lead.name} masuk ke kolom pipeline "Baru".`)
      setForm(emptyForm)
      setFormOpen(false)
    },
    onError: (e) => toast.error('Gagal membuat lead', e.message),
  })

  const setStatus = useMutation({
    mutationFn: (v: { id: string; status: string }) => api<LeadRow>('/leads', {
      method: 'PATCH',
      body: JSON.stringify(v),
    }),
    onSuccess: (lead) => {
      qc.invalidateQueries({ queryKey: ['leads'] })
      const label = PIPELINE.find((p) => p.status === lead.status)?.label ?? lead.status
      toast.success('Status diperbarui', `${lead.name} dipindahkan ke "${label}".`)
    },
    onError: (e) => toast.error('Gagal mengubah status', e.message),
  })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!form.name.trim()) { toast.error('Data belum lengkap', 'Nama lead wajib diisi.'); return }
    create.mutate()
  }

  return (
    <div>
      <PageHeader
        title="Leads & Pipeline"
        description="Prospek penjualan dari kontak baru sampai menjadi customer"
        action={can('crm.view') && !formOpen ? (
          <Button onClick={() => setFormOpen(true)}><Plus className="h-4 w-4" /> Lead Baru</Button>
        ) : undefined}
      />

      {formOpen && can('crm.view') && (
        <Card className="mb-5">
          <CardHeader
            title="Lead Baru"
            subtitle="Prospek baru masuk ke pipeline dengan status Baru"
            action={(
              <Button variant="ghost" size="icon" aria-label="Tutup form" onClick={() => { setFormOpen(false); setForm(emptyForm) }}>
                <X className="h-4 w-4" />
              </Button>
            )}
          />
          <form onSubmit={submit}>
            <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Nama *">
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Nama kontak" required />
              </Field>
              <Field label="Perusahaan">
                <Input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} placeholder="Nama perusahaan (opsional)" />
              </Field>
              <Field label="Sumber">
                <Select value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>
                  <option value="">— Tidak ditentukan —</option>
                  {Object.entries(SOURCE_OPTIONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
              </Field>
              <Field label="Email">
                <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="nama@perusahaan.com" />
              </Field>
              <Field label="Telepon">
                <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+62..." />
              </Field>
              <div className="sm:col-span-2 lg:col-span-3">
                <Field label="Catatan">
                  <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Kebutuhan, potensi nilai deal, langkah berikutnya..." />
                </Field>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3 dark:border-slate-800">
              <Button type="button" variant="outline" onClick={() => { setFormOpen(false); setForm(emptyForm) }}>Batal</Button>
              <Button type="submit" loading={create.isPending}>Simpan Lead</Button>
            </div>
          </form>
        </Card>
      )}

      <Card className="p-4">
        <div className="relative mb-4 min-w-52 max-w-md">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            placeholder="Cari nama, perusahaan, email, telepon..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8"
          />
        </div>

        {isLoading && <LoadingState label="Memuat pipeline..." />}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (
          <div className="overflow-x-auto pb-1">
            <div className="grid min-w-[1500px] grid-cols-6 gap-3">
              {PIPELINE.map((col) => {
                const leads = byStatus.get(col.status) ?? []
                return (
                  <div key={col.status} className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/50">
                    <div className="mb-3 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className={`h-2 w-2 rounded-full ${col.dot}`} aria-hidden />
                        <span className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">{col.label}</span>
                      </div>
                      <Badge>{leads.length}</Badge>
                    </div>
                    <div className="space-y-2">
                      {leads.length === 0 && (
                        <p className="rounded-lg border border-dashed border-slate-200 px-3 py-6 text-center text-xs text-slate-400 dark:border-slate-700 dark:text-slate-500">
                          Kosong
                        </p>
                      )}
                      {leads.map((lead) => (
                        <div key={lead.id} className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-700 dark:bg-slate-900">
                          <p className="text-sm font-medium leading-tight text-slate-900 dark:text-white">{lead.name}</p>
                          {lead.company && <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">{lead.company}</p>}
                          {lead.notes && (
                            <p className="mt-1.5 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">{lead.notes}</p>
                          )}
                          {lead.convertedCustomer && (
                            <p className="mt-1.5 flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                              <Users className="h-3 w-3" /> Customer: {lead.convertedCustomer.name}
                            </p>
                          )}
                          {can('crm.view') && (
                            <Select
                              aria-label={`Ubah status ${lead.name}`}
                              className="mt-2 h-8 text-xs"
                              value={lead.status}
                              disabled={setStatus.isPending}
                              onChange={(e) => setStatus.mutate({ id: lead.id, status: e.target.value })}
                            >
                              {PIPELINE.map((p) => <option key={p.status} value={p.status}>{p.label}</option>)}
                            </Select>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </Card>
    </div>
  )
}
