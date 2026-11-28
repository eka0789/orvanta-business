'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Download, Pencil, Plus, Search, X } from 'lucide-react'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatRupiah, formatDate } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { exportCsv } from '@/lib/export-csv'
import { useToast } from '@/components/toast'
import {
  Button, Card, PageHeader, ErrorState, EmptyState, Input, Select, Field, Label,
  Table, THead, TH, TBody, TR, TD, Badge, Toolbar, Pagination, TableSkeleton, StatCard, statusLabel,
} from '@/components/ui'

// ── Bentuk data API ──
interface SalaryComponent { name: string; amount: number }

interface Employee {
  id: string
  code: string
  name: string
  position: string | null
  department: string | null
  email: string | null
  phone: string | null
  hireDate: string
  baseSalary: string
  allowancesJson: string | null
  deductionsJson: string | null
  status: string
  createdAt: string
}

interface EmployeeList {
  items: Employee[]
  pagination: ApiPagination
}

interface HrStats {
  activeCount: number
  inactiveCount: number
  monthlyPayroll: number
}

/** Draft baris komponen tunjangan/potongan pada form (amount masih string input). */
interface ComponentDraft { name: string; amount: string }

const STATUS_OPTIONS = ['ACTIVE', 'INACTIVE'] as const

/** Parse aman allowancesJson/deductionsJson — fallback array kosong bila JSON rusak. */
function parseComponents(json: string | null | undefined): SalaryComponent[] {
  try {
    const parsed: unknown = json ? JSON.parse(json) : []
    if (!Array.isArray(parsed)) return []
    const out: SalaryComponent[] = []
    for (const item of parsed) {
      if (item && typeof item === 'object' && 'name' in item && 'amount' in item) {
        const c = item as Record<string, unknown>
        if (typeof c.name === 'string' && typeof c.amount === 'number') out.push({ name: c.name, amount: c.amount })
      }
    }
    return out
  } catch {
    return []
  }
}

function sumComponents(json: string | null | undefined): number {
  return parseComponents(json).reduce((a, c) => a + (Number(c.amount) || 0), 0)
}

const nf = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 })

export default function EmployeesPage() {
  const can = useCan()
  const qc = useQueryClient()

  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [showForm, setShowForm] = useState(false)

  const canManage = can('hr.manage')

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['hr-employees', page, search, status],
    queryFn: () => api<EmployeeList>(`/hr/employees${qs({ page, pageSize: 20, search: search || undefined, status: status || undefined })}`),
  })

  // Statistik global (jumlah aktif/nonaktif via pagination.total, payroll bulanan dari karyawan aktif)
  const { data: stats } = useQuery({
    queryKey: ['hr-employees-stats'],
    queryFn: async (): Promise<HrStats> => {
      const [active, inactive] = await Promise.all([
        api<EmployeeList>(`/hr/employees${qs({ page: 1, pageSize: 100, status: 'ACTIVE' })}`),
        api<EmployeeList>(`/hr/employees${qs({ page: 1, pageSize: 1, status: 'INACTIVE' })}`),
      ])
      const monthlyPayroll = active.items.reduce(
        (a, e) => a + (Number(e.baseSalary) || 0) + sumComponents(e.allowancesJson), 0,
      )
      return { activeCount: active.pagination.total, inactiveCount: inactive.pagination.total, monthlyPayroll }
    },
  })

  const exportList = () => {
    if (!data) return
    exportCsv(
      'karyawan',
      ['Kode', 'Nama', 'Jabatan', 'Departemen', 'TglMasuk', 'GajiPokok', 'Tunjangan', 'Potongan', 'Status'],
      data.items.map((row) => [
        row.code,
        row.name,
        row.position ?? '',
        row.department ?? '',
        formatDate(row.hireDate),
        Number(row.baseSalary) || 0,
        sumComponents(row.allowancesJson),
        sumComponents(row.deductionsJson),
        statusLabel(row.status),
      ]),
    )
  }

  if (!can('hr.view')) return <ErrorState message="Anda tidak memiliki akses modul HR" />

  return (
    <div>
      <PageHeader
        title="Karyawan"
        description="Data karyawan, gaji pokok, serta komponen tunjangan & potongan"
        action={canManage ? (
          <Button onClick={() => setShowForm((v) => !v)}>
            {showForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />} Karyawan Baru
          </Button>
        ) : undefined}
      />

      {canManage && showForm && (
        <NewEmployeeForm
          onClose={() => setShowForm(false)}
          onCreated={() => {
            void qc.invalidateQueries({ queryKey: ['hr-employees'] })
            void qc.invalidateQueries({ queryKey: ['hr-employees-stats'] })
          }}
        />
      )}

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Karyawan Aktif" value={stats ? nf.format(stats.activeCount) : '—'} />
        <StatCard label="Karyawan Nonaktif" value={stats ? nf.format(stats.inactiveCount) : '—'} />
        <StatCard label="Payroll Bulanan" value={stats ? formatRupiah(stats.monthlyPayroll) : '—'} sub="Gaji pokok + tunjangan karyawan aktif" />
      </div>

      <Card>
        <Toolbar>
          <div className="relative min-w-52 flex-1">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input placeholder="Cari kode atau nama karyawan..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} className="pl-8" />
          </div>
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }} className="w-44">
            <option value="">Semua status</option>
            {STATUS_OPTIONS.map((v) => <option key={v} value={v}>{statusLabel(v)}</option>)}
          </Select>
          <Button variant="outline" onClick={exportList} disabled={!data || data.items.length === 0}>
            <Download className="h-4 w-4" /> Ekspor CSV
          </Button>
        </Toolbar>

        {isLoading && (
          <Table minW={1250}>
            <THead>
              <TR><TH></TH><TH>Kode</TH><TH>Nama</TH><TH>Jabatan</TH><TH>Departemen</TH><TH>Tgl Masuk</TH><TH className="text-right">Gaji Pokok</TH><TH className="text-right">Tunjangan</TH><TH className="text-right">Potongan</TH><TH>Status</TH>{canManage && <TH></TH>}</TR>
            </THead>
            <TableSkeleton rows={6} cols={canManage ? 11 : 10} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? <EmptyState title="Belum ada karyawan" description="Tambahkan karyawan untuk mulai mengelola payroll." action={canManage ? <Button size="sm" onClick={() => setShowForm(true)}><Plus className="h-3.5 w-3.5" /> Karyawan Baru</Button> : undefined} />
          : (
            <>
              <Table minW={1250}>
                <THead>
                  <TR>
                    <TH className="w-8"></TH>
                    <TH>Kode</TH><TH>Nama</TH><TH>Jabatan</TH><TH>Departemen</TH><TH>Tgl Masuk</TH>
                    <TH className="text-right">Gaji Pokok</TH><TH className="text-right">Tunjangan</TH><TH className="text-right">Potongan</TH>
                    <TH>Status</TH>{canManage && <TH></TH>}
                  </TR>
                </THead>
                <TBody>
                  {data.items.map((row) => (
                    <EmployeeRow key={row.id} row={row} canManage={canManage} onChanged={() => {
                      void qc.invalidateQueries({ queryKey: ['hr-employees'] })
                      void qc.invalidateQueries({ queryKey: ['hr-employees-stats'] })
                    }} />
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

// ── Baris tabel: expandable detail komponen + inline edit sederhana ──
function EmployeeRow({ row, canManage, onChanged }: { row: Employee; canManage: boolean; onChanged: () => void }) {
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(row.name)
  const [baseSalary, setBaseSalary] = useState(String(Number(row.baseSalary) || 0))
  const [status, setStatus] = useState(row.status)

  const allowances = parseComponents(row.allowancesJson)
  const deductions = parseComponents(row.deductionsJson)
  const totalAllowance = allowances.reduce((a, c) => a + (Number(c.amount) || 0), 0)
  const totalDeduction = deductions.reduce((a, c) => a + (Number(c.amount) || 0), 0)

  const patch = useMutation({
    mutationFn: (input: { name: string; baseSalary: number; status: string }) =>
      api<Employee>('/hr/employees', { method: 'PATCH', body: JSON.stringify({ id: row.id, ...input }) }),
    onSuccess: () => {
      toast.success('Karyawan diperbarui', row.code)
      setEditing(false)
      onChanged()
    },
    onError: (e) => toast.error('Gagal menyimpan perubahan', e.message),
  })

  const save = () => {
    const salary = Number(baseSalary)
    if (name.trim().length < 2) { toast.error('Nama minimal 2 karakter'); return }
    if (Number.isNaN(salary) || salary < 0) { toast.error('Gaji pokok harus angka ≥ 0'); return }
    patch.mutate({ name: name.trim(), baseSalary: salary, status })
  }

  return (
    <>
      <TR>
        <TD>
          <button
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
            onClick={() => setOpen((v) => !v)}
            aria-label={open ? 'Tutup detail komponen' : 'Lihat detail komponen'}
          >
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </TD>
        <TD className="font-medium text-slate-900 dark:text-slate-100">{row.code}</TD>
        <TD className="max-w-[280px]">
          {editing ? <Input value={name} onChange={(e) => setName(e.target.value)} className="min-w-40" /> : row.name}
          {row.email && !editing && <span className="block text-xs text-slate-400">{row.email}</span>}
        </TD>
        <TD>{row.position ?? '—'}</TD>
        <TD>{row.department ?? '—'}</TD>
        <TD className="whitespace-nowrap">{formatDate(row.hireDate)}</TD>
        <TD className="whitespace-nowrap text-right tabular-nums">
          {editing ? <Input type="number" min={0} value={baseSalary} onChange={(e) => setBaseSalary(e.target.value)} className="w-32 text-right" /> : formatRupiah(row.baseSalary)}
        </TD>
        <TD className="whitespace-nowrap text-right tabular-nums">
          {formatRupiah(totalAllowance)}
          {allowances.length > 0 && <span className="ml-1 text-xs text-slate-400">({allowances.length})</span>}
        </TD>
        <TD className="whitespace-nowrap text-right tabular-nums">
          {formatRupiah(totalDeduction)}
          {deductions.length > 0 && <span className="ml-1 text-xs text-slate-400">({deductions.length})</span>}
        </TD>
        <TD className="whitespace-nowrap">
          {editing
            ? (
              <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-32">
                {STATUS_OPTIONS.map((v) => <option key={v} value={v}>{statusLabel(v)}</option>)}
              </Select>
            )
            : <Badge status={row.status}>{statusLabel(row.status)}</Badge>}
        </TD>
        {canManage && (
          <TD className="whitespace-nowrap text-right">
            {editing ? (
              <div className="flex items-center gap-1.5">
                <Button size="sm" loading={patch.isPending} onClick={save}>Simpan</Button>
                <Button size="sm" variant="ghost" onClick={() => { setEditing(false); setName(row.name); setBaseSalary(String(Number(row.baseSalary) || 0)); setStatus(row.status) }}>Batal</Button>
              </div>
            ) : (
              <Button size="sm" variant="outline" onClick={() => { setEditing(true); setOpen(false) }}>
                <Pencil className="h-3.5 w-3.5" /> Edit
              </Button>
            )}
          </TD>
        )}
      </TR>
      {open && (
        <TR>
          <TD colSpan={canManage ? 11 : 10} className="bg-slate-50/70 dark:bg-slate-800/40">
            <div className="grid gap-6 py-1 sm:grid-cols-2">
              <div>
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Tunjangan</p>
                {allowances.length === 0
                  ? <p className="text-sm text-slate-400">Tidak ada komponen tunjangan.</p>
                  : (
                    <ul className="space-y-1">
                      {allowances.map((c, i) => (
                        <li key={`${c.name}-${i}`} className="flex items-center justify-between gap-4 text-sm">
                          <span className="text-slate-600 dark:text-slate-300">{c.name}</span>
                          <span className="tabular-nums text-slate-700 dark:text-slate-200">{formatRupiah(c.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
              </div>
              <div>
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Potongan</p>
                {deductions.length === 0
                  ? <p className="text-sm text-slate-400">Tidak ada komponen potongan.</p>
                  : (
                    <ul className="space-y-1">
                      {deductions.map((c, i) => (
                        <li key={`${c.name}-${i}`} className="flex items-center justify-between gap-4 text-sm">
                          <span className="text-slate-600 dark:text-slate-300">{c.name}</span>
                          <span className="tabular-nums text-slate-700 dark:text-slate-200">{formatRupiah(c.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
              </div>
            </div>
            <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
              Kontak: {row.phone ?? '—'} · Email: {row.email ?? '—'} · Dibuat {formatDate(row.createdAt)}
            </p>
          </TD>
        </TR>
      )}
    </>
  )
}

// ── Form karyawan baru dengan repeater tunjangan & potongan ──
function NewEmployeeForm({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const toast = useToast()
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [position, setPosition] = useState('')
  const [department, setDepartment] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [hireDate, setHireDate] = useState('')
  const [baseSalary, setBaseSalary] = useState('')
  const [allowances, setAllowances] = useState<ComponentDraft[]>([])
  const [deductions, setDeductions] = useState<ComponentDraft[]>([])

  const create = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api<{ id?: string; error?: string }>('/hr/employees', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: (res, payload) => {
      if (res.error === 'CODE_EXISTS') {
        toast.error('Kode sudah digunakan', 'Kode karyawan tersebut sudah terdaftar — gunakan kode lain.')
        return
      }
      const p = payload as { code?: string }
      toast.success('Karyawan ditambahkan', p.code)
      onClose()
      onCreated()
    },
    onError: (e) => toast.error('Gagal menambah karyawan', e.message),
  })

  const submit = () => {
    const salary = Number(baseSalary)
    if (code.trim().length < 2) { toast.error('Kode minimal 2 karakter'); return }
    if (name.trim().length < 2) { toast.error('Nama minimal 2 karakter'); return }
    if (!hireDate) { toast.error('Tanggal masuk wajib diisi'); return }
    if (Number.isNaN(salary) || salary < 0) { toast.error('Gaji pokok harus angka ≥ 0'); return }
    create.mutate({
      code: code.trim(),
      name: name.trim(),
      position: position.trim() || undefined,
      department: department.trim() || undefined,
      email: email.trim() || undefined,
      phone: phone.trim() || undefined,
      hireDate,
      baseSalary: salary,
      allowances: cleanComponents(allowances),
      deductions: cleanComponents(deductions),
    })
  }

  return (
    <Card className="mb-6 p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Karyawan Baru</h3>
        <Button size="sm" variant="ghost" onClick={onClose}><X className="h-4 w-4" /> Tutup</Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Kode *"><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="KRY-001" /></Field>
        <Field label="Nama *"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nama lengkap" /></Field>
        <Field label="Jabatan"><Input value={position} onChange={(e) => setPosition(e.target.value)} placeholder="Staf Gudang" /></Field>
        <Field label="Departemen"><Input value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="Operasional" /></Field>
        <Field label="Email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nama@perusahaan.co.id" /></Field>
        <Field label="Telepon"><Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0812..." /></Field>
        <Field label="Tgl Masuk *"><Input type="date" value={hireDate} onChange={(e) => setHireDate(e.target.value)} /></Field>
        <Field label="Gaji Pokok *"><Input type="number" min={0} value={baseSalary} onChange={(e) => setBaseSalary(e.target.value)} placeholder="5000000" /></Field>
      </div>

      <div className="mt-5 grid gap-6 lg:grid-cols-2">
        <ComponentRepeater title="Tunjangan" items={allowances} onChange={setAllowances} />
        <ComponentRepeater title="Potongan" items={deductions} onChange={setDeductions} />
      </div>

      <div className="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
        <Button variant="outline" onClick={onClose}>Batal</Button>
        <Button loading={create.isPending} onClick={submit}>Simpan Karyawan</Button>
      </div>
    </Card>
  )
}

/** Buang baris kosong, rapikan nama & jumlah. */
function cleanComponents(items: ComponentDraft[]): { name: string; amount: number }[] {
  return items
    .filter((c) => c.name.trim().length > 0)
    .map((c) => ({ name: c.name.trim(), amount: Number(c.amount) || 0 }))
}

// ── Repeater komponen (baris nama + jumlah, tambah/hapus) ──
function ComponentRepeater({ title, items, onChange }: { title: string; items: ComponentDraft[]; onChange: (items: ComponentDraft[]) => void }) {
  const update = (i: number, patch: Partial<ComponentDraft>) => {
    onChange(items.map((c, idx) => (idx === i ? { ...c, ...patch } : c)))
  }
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <Label className="mb-0">{title}</Label>
        <Button size="sm" variant="outline" onClick={() => onChange([...items, { name: '', amount: '' }])}>
          <Plus className="h-3.5 w-3.5" /> Tambah
        </Button>
      </div>
      {items.length === 0 && <p className="text-xs text-slate-400">Belum ada komponen {title.toLowerCase()}.</p>}
      <div className="space-y-2">
        {items.map((c, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input value={c.name} onChange={(e) => update(i, { name: e.target.value })} placeholder={`Nama ${title.toLowerCase()} (mis. Transport)`} />
            <Input type="number" min={0} value={c.amount} onChange={(e) => update(i, { amount: e.target.value })} placeholder="Jumlah" className="w-36" />
            <Button size="icon" variant="ghost" onClick={() => onChange(items.filter((_, idx) => idx !== i))} aria-label={`Hapus komponen ${title}`}>
              <X className="h-4 w-4" />
            </Button>
          </div>
        ))}
      </div>
    </div>
  )
}
