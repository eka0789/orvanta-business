'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Info, Plus, X } from 'lucide-react'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatNumber, formatDate, formatRupiah, cn } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import {
  Button, Card, PageHeader, ErrorState, EmptyState, Input, Select, Field,
  Table, THead, TH, TBody, TR, TD, Badge, Toolbar, Pagination, TableSkeleton, statusLabel,
} from '@/components/ui'

// ── Bentuk data API ──
interface EmployeeLite { id: string; code: string; name: string; position: string | null; department: string | null }
interface EmployeeApiRow { id: string; code: string; name: string; position: string | null; department: string | null; status: string }
interface EmployeeListApi { items: EmployeeApiRow[]; pagination: ApiPagination }

interface AttendanceRecordRow {
  id: string
  employeeId: string
  date: string
  checkIn: string | null
  checkOut: string | null
  status: string
  notes: string | null
  employee: { code: string; name: string; position: string | null; department: string | null }
}
interface AttendanceDay {
  date: string
  records: AttendanceRecordRow[]
  notCheckedIn: EmployeeLite[]
}

interface LeaveRow {
  id: string
  employeeId: string
  type: string
  startDate: string
  endDate: string
  days: number
  reason: string | null
  status: string
  createdAt: string
  employee: { code: string; name: string } | null
}
interface LeaveList { items: LeaveRow[]; pagination: ApiPagination }

interface OvertimeRow {
  id: string
  employeeId: string
  date: string
  hours: string
  ratePerHour: string
  amount: string
  reason: string | null
  status: string
  createdAt: string
  employee: { code: string; name: string } | null
}
interface OvertimeList { items: OvertimeRow[]; pagination: ApiPagination }

// ── Label & gaya status lokal ──
const ATT_STATUS_LABELS: Record<string, string> = {
  PRESENT: 'Hadir', LATE: 'Terlambat', ABSENT: 'Tidak Hadir', LEAVE: 'Cuti', HOLIDAY: 'Hari Libur',
}
const ATT_STATUS_STYLES: Record<string, string> = {
  PRESENT: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  LATE: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  ABSENT: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
  LEAVE: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300',
  HOLIDAY: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
}
const LEAVE_TYPE_LABELS: Record<string, string> = {
  ANNUAL: 'Tahunan', SICK: 'Sakit', UNPAID: 'Tidak Dibayar', OTHER: 'Lainnya',
}

const TABS = [
  { key: 'attendance', label: 'Absensi' },
  { key: 'leave', label: 'Cuti' },
  { key: 'overtime', label: 'Lembur' },
] as const
type TabKey = (typeof TABS)[number]['key']

const AMOUNT_COLS = 'text-right tabular-nums'

function todayISO(): string {
  return new Date().toISOString().slice(0, 10)
}

function formatTime(value: string | null | undefined): string {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
}

function AttBadge({ status }: { status: string }) {
  return (
    <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium', ATT_STATUS_STYLES[status] ?? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300')}>
      {ATT_STATUS_LABELS[status] ?? status}
    </span>
  )
}

export default function HrOperationsPage() {
  const can = useCan()
  const [tab, setTab] = useState<TabKey>('attendance')

  const canView = can('hr.view')
  const canManage = can('hr.manage')

  // Daftar karyawan aktif bersama untuk semua form
  const { data: employeesData, error: employeesError, refetch: employeesRefetch } = useQuery({
    queryKey: ['hr-ops-employees'],
    queryFn: () => api<EmployeeListApi>(`/hr/employees${qs({ page: 1, pageSize: 100, status: 'ACTIVE' })}`),
    enabled: canView,
  })
  const employees: EmployeeLite[] = (employeesData?.items ?? []).map((e) => ({
    id: e.id, code: e.code, name: e.name, position: e.position, department: e.department,
  }))

  if (!canView) return <ErrorState message="Anda tidak memiliki akses modul HR" />

  return (
    <div>
      <PageHeader
        title="Absensi, Cuti & Lembur"
        description="Operasional HR harian (FR-010) — lembur disetujui otomatis masuk payroll periode berikutnya"
      />

      <div className="mb-4 flex gap-1 border-b border-slate-200 dark:border-slate-800">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              '-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors',
              tab === t.key
                ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {employeesError && <div className="mb-4"><ErrorState message={employeesError.message} onRetry={employeesRefetch} /></div>}

      {tab === 'attendance' && <AttendanceSection canManage={canManage} employees={employees} />}
      {tab === 'leave' && <LeaveSection canManage={canManage} employees={employees} />}
      {tab === 'overtime' && <OvertimeSection canManage={canManage} employees={employees} />}
    </div>
  )
}

// ─────────────────────────── Absensi ───────────────────────────
function AttendanceSection({ canManage, employees }: { canManage: boolean; employees: EmployeeLite[] }) {
  const toast = useToast()
  const qc = useQueryClient()
  const [attDate, setAttDate] = useState(todayISO())

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['attendance', attDate],
    queryFn: () => api<AttendanceDay>(`/hr/attendance${qs({ date: attDate })}`),
  })

  const markPresent = useMutation({
    mutationFn: (employeeId: string) =>
      api<{ id: string }>('/hr/attendance', { method: 'POST', body: JSON.stringify({ employeeId, date: attDate, status: 'PRESENT' }) }),
    onSuccess: () => {
      toast.success('Kehadiran dicatat', `Status PRESENT untuk tanggal ${formatDate(attDate)}.`)
      void qc.invalidateQueries({ queryKey: ['attendance'] })
    },
    onError: (e) => toast.error('Gagal mencatat kehadiran', e.message),
  })

  return (
    <div className="space-y-6">
      <Card>
        <Toolbar>
          <Field label="Tanggal">
            <Input type="date" value={attDate} onChange={(e) => setAttDate(e.target.value)} className="w-44" />
          </Field>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {data ? `${data.records.length} tercatat · ${data.notCheckedIn.length} belum absen` : 'Memuat...'}
          </p>
        </Toolbar>

        {isLoading && (
          <Table>
            <THead><TR><TH>Karyawan</TH><TH>Departemen</TH><TH>Status</TH><TH>Check In</TH><TH>Check Out</TH><TH>Catatan</TH></TR></THead>
            <TableSkeleton rows={5} cols={6} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.records.length === 0
          ? <EmptyState title="Belum ada absensi" description="Belum ada karyawan yang tercatat pada tanggal ini." />
          : (
            <Table>
              <THead><TR><TH>Karyawan</TH><TH>Departemen</TH><TH>Status</TH><TH>Check In</TH><TH>Check Out</TH><TH>Catatan</TH></TR></THead>
              <TBody>
                {data.records.map((r) => (
                  <TR key={r.id}>
                    <TD>
                      <span className="font-medium text-slate-800 dark:text-slate-200">{r.employee.code} · {r.employee.name}</span>
                      {r.employee.position && <span className="block text-xs text-slate-500 dark:text-slate-400">{r.employee.position}</span>}
                    </TD>
                    <TD>{r.employee.department ?? '—'}</TD>
                    <TD><AttBadge status={r.status} /></TD>
                    <TD className="tabular-nums">{formatTime(r.checkIn)}</TD>
                    <TD className="tabular-nums">{formatTime(r.checkOut)}</TD>
                    <TD className="max-w-40 truncate text-slate-500 dark:text-slate-400">{r.notes ?? '—'}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          ))}
      </Card>

      {data && data.notCheckedIn.length > 0 && (
        <Card>
          <CardHeaderLocal
            title="Belum Absen"
            subtitle={`Karyawan aktif tanpa record absensi pada ${formatDate(attDate)}`}
          />
          <Table>
            <THead><TR><TH>Karyawan</TH><TH>Departemen</TH>{canManage && <TH className="text-right">Aksi</TH>}</TR></THead>
            <TBody>
              {data.notCheckedIn.map((e) => (
                <TR key={e.id}>
                  <TD>
                    <span className="font-medium text-slate-800 dark:text-slate-200">{e.code} · {e.name}</span>
                    {e.position && <span className="block text-xs text-slate-500 dark:text-slate-400">{e.position}</span>}
                  </TD>
                  <TD>{e.department ?? '—'}</TD>
                  {canManage && (
                    <TD className="text-right">
                      <Button size="sm" variant="outline" loading={markPresent.isPending && markPresent.variables === e.id} onClick={() => markPresent.mutate(e.id)}>
                        <Check className="h-3.5 w-3.5" /> Set Hadir
                      </Button>
                    </TD>
                  )}
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
    </div>
  )
}

// ─────────────────────────── Cuti ───────────────────────────
function LeaveSection({ canManage, employees }: { canManage: boolean; employees: EmployeeLite[] }) {
  const toast = useToast()
  const confirm = useConfirm()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState('')
  const [showForm, setShowForm] = useState(false)

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['hr-leave', page, statusFilter],
    queryFn: () => api<LeaveList>(`/hr/leave${qs({ page, pageSize: 10, status: statusFilter || undefined })}`),
  })

  const decide = useMutation({
    mutationFn: (input: { id: string; status: 'APPROVED' | 'REJECTED' }) =>
      api<LeaveRow>('/hr/leave', { method: 'PUT', body: JSON.stringify(input) }),
    onSuccess: (_, vars) => {
      toast.success(vars.status === 'APPROVED' ? 'Cuti disetujui' : 'Cuti ditolak')
      void qc.invalidateQueries({ queryKey: ['hr-leave'] })
    },
    onError: (e) => toast.error('Gagal memutus pengajuan', e.message),
  })

  const onDecide = async (row: LeaveRow, status: 'APPROVED' | 'REJECTED') => {
    const answer = await confirm({
      title: status === 'APPROVED' ? 'Setujui pengajuan cuti?' : 'Tolak pengajuan cuti?',
      message: `${row.employee?.name ?? 'Karyawan'} · ${formatDate(row.startDate)} – ${formatDate(row.endDate)} (${row.days} hari)`,
      confirmLabel: status === 'APPROVED' ? 'Setujui' : 'Tolak',
      danger: status === 'REJECTED',
    })
    if (!answer) return
    decide.mutate({ id: row.id, status })
  }

  return (
    <div className="space-y-6">
      {canManage && (showForm
        ? <NewLeaveForm employees={employees} onClose={() => setShowForm(false)} onCreated={() => { void qc.invalidateQueries({ queryKey: ['hr-leave'] }); setPage(1) }} />
        : (
          <div className="flex justify-end">
            <Button onClick={() => setShowForm(true)}><Plus className="h-4 w-4" /> Ajukan Cuti</Button>
          </div>
        ))}

      <Card>
        <Toolbar>
          <Select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }} className="w-44">
            <option value="">Semua status</option>
            {['PENDING', 'APPROVED', 'REJECTED'].map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </Select>
        </Toolbar>

        {isLoading && (
          <Table>
            <THead><TR><TH>Karyawan</TH><TH>Jenis</TH><TH>Periode</TH><TH className="text-right">Hari</TH><TH>Alasan</TH><TH>Status</TH>{canManage && <TH></TH>}</TR></THead>
            <TableSkeleton rows={5} cols={canManage ? 7 : 6} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? <EmptyState title="Belum ada pengajuan cuti" description="Pengajuan cuti karyawan akan tampil di sini." />
          : (
            <>
              <Table>
                <THead><TR><TH>Karyawan</TH><TH>Jenis</TH><TH>Periode</TH><TH className="text-right">Hari</TH><TH>Alasan</TH><TH>Status</TH>{canManage && <TH></TH>}</TR></THead>
                <TBody>
                  {data.items.map((row) => (
                    <TR key={row.id}>
                      <TD className="font-medium text-slate-800 dark:text-slate-200">
                        {row.employee ? `${row.employee.code} · ${row.employee.name}` : '(karyawan terhapus)'}
                      </TD>
                      <TD>{LEAVE_TYPE_LABELS[row.type] ?? row.type}</TD>
                      <TD className="whitespace-nowrap">{formatDate(row.startDate)} – {formatDate(row.endDate)}</TD>
                      <TD className={AMOUNT_COLS}>{row.days}</TD>
                      <TD className="max-w-40 truncate text-slate-500 dark:text-slate-400">{row.reason ?? '—'}</TD>
                      <TD><Badge status={row.status}>{statusLabel(row.status)}</Badge></TD>
                      {canManage && (
                        <TD>
                          {row.status === 'PENDING' && (
                            <div className="flex justify-end gap-1.5">
                              <Button size="sm" variant="outline" loading={decide.isPending && decide.variables?.id === row.id} onClick={() => void onDecide(row, 'APPROVED')}>
                                <Check className="h-3.5 w-3.5" /> Setujui
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => void onDecide(row, 'REJECTED')}>
                                <X className="h-3.5 w-3.5" /> Tolak
                              </Button>
                            </div>
                          )}
                        </TD>
                      )}
                    </TR>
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

function NewLeaveForm({ employees, onClose, onCreated }: { employees: EmployeeLite[]; onClose: () => void; onCreated: () => void }) {
  const toast = useToast()
  const [employeeId, setEmployeeId] = useState('')
  const [type, setType] = useState('ANNUAL')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [reason, setReason] = useState('')

  const create = useMutation({
    mutationFn: (payload: { employeeId: string; type: string; startDate: string; endDate: string; reason?: string }) =>
      api<LeaveRow>('/hr/leave', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: (res) => {
      toast.success('Pengajuan cuti dibuat', `${res.days} hari — menunggu persetujuan.`)
      onClose()
      onCreated()
    },
    onError: (e) => toast.error('Gagal mengajukan cuti', e.message),
  })

  const submit = () => {
    if (!employeeId) { toast.error('Karyawan wajib dipilih'); return }
    if (!startDate || !endDate) { toast.error('Tanggal mulai & selesai wajib diisi'); return }
    if (endDate < startDate) { toast.error('Tanggal selesai tidak boleh sebelum tanggal mulai'); return }
    create.mutate({ employeeId, type, startDate, endDate, reason: reason.trim() || undefined })
  }

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Ajukan Cuti</h3>
        <Button size="sm" variant="ghost" onClick={onClose}><X className="h-4 w-4" /> Tutup</Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Karyawan *">
          <Select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <option value="">— Pilih karyawan —</option>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.code} · {e.name}</option>)}
          </Select>
        </Field>
        <Field label="Jenis *">
          <Select value={type} onChange={(e) => setType(e.target.value)}>
            {Object.entries(LEAVE_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </Field>
        <Field label="Mulai *"><Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></Field>
        <Field label="Selesai *"><Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></Field>
        <Field label="Alasan"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Mis. acara keluarga" /></Field>
      </div>
      <div className="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
        <Button variant="outline" onClick={onClose}>Batal</Button>
        <Button loading={create.isPending} onClick={submit}>Ajukan</Button>
      </div>
    </Card>
  )
}

// ─────────────────────────── Lembur ───────────────────────────
function OvertimeSection({ canManage, employees }: { canManage: boolean; employees: EmployeeLite[] }) {
  const toast = useToast()
  const confirm = useConfirm()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState('')
  const [showForm, setShowForm] = useState(false)

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['hr-overtime', page, statusFilter],
    queryFn: () => api<OvertimeList>(`/hr/overtime${qs({ page, pageSize: 10, status: statusFilter || undefined })}`),
  })

  const decide = useMutation({
    mutationFn: (input: { id: string; status: 'APPROVED' | 'REJECTED' }) =>
      api<OvertimeRow>('/hr/overtime', { method: 'PUT', body: JSON.stringify(input) }),
    onSuccess: (_, vars) => {
      toast.success(vars.status === 'APPROVED' ? 'Lembur disetujui' : 'Lembur ditolak')
      void qc.invalidateQueries({ queryKey: ['hr-overtime'] })
    },
    onError: (e) => toast.error('Gagal memutus pengajuan', e.message),
  })

  const onDecide = async (row: OvertimeRow, status: 'APPROVED' | 'REJECTED') => {
    const answer = await confirm({
      title: status === 'APPROVED' ? 'Setujui pengajuan lembur?' : 'Tolak pengajuan lembur?',
      message: `${row.employee?.name ?? 'Karyawan'} · ${formatDate(row.date)} · ${formatNumber(row.hours)} jam (${formatRupiah(row.amount)})`,
      confirmLabel: status === 'APPROVED' ? 'Setujui' : 'Tolak',
      danger: status === 'REJECTED',
    })
    if (!answer) return
    decide.mutate({ id: row.id, status })
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-2 rounded-xl border border-indigo-200 bg-indigo-50/60 px-4 py-3 text-sm text-indigo-800 dark:border-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-200">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        <p>OT disetujui otomatis masuk payroll periode berikutnya.</p>
      </div>

      {canManage && (showForm
        ? <NewOvertimeForm employees={employees} onClose={() => setShowForm(false)} onCreated={() => { void qc.invalidateQueries({ queryKey: ['hr-overtime'] }); setPage(1) }} />
        : (
          <div className="flex justify-end">
            <Button onClick={() => setShowForm(true)}><Plus className="h-4 w-4" /> Ajukan Lembur</Button>
          </div>
        ))}

      <Card>
        <Toolbar>
          <Select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }} className="w-44">
            <option value="">Semua status</option>
            {['PENDING', 'APPROVED', 'REJECTED'].map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </Select>
        </Toolbar>

        {isLoading && (
          <Table>
            <THead><TR><TH>Karyawan</TH><TH>Tanggal</TH><TH className="text-right">Jam</TH><TH className="text-right">Tarif/Jam</TH><TH className="text-right">Jumlah</TH><TH>Status</TH>{canManage && <TH></TH>}</TR></THead>
            <TableSkeleton rows={5} cols={canManage ? 7 : 6} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? <EmptyState title="Belum ada pengajuan lembur" description="Pengajuan lembur karyawan akan tampil di sini." />
          : (
            <>
              <Table>
                <THead><TR><TH>Karyawan</TH><TH>Tanggal</TH><TH className="text-right">Jam</TH><TH className="text-right">Tarif/Jam</TH><TH className="text-right">Jumlah</TH><TH>Status</TH>{canManage && <TH></TH>}</TR></THead>
                <TBody>
                  {data.items.map((row) => (
                    <TR key={row.id}>
                      <TD className="font-medium text-slate-800 dark:text-slate-200">
                        {row.employee ? `${row.employee.code} · ${row.employee.name}` : '(karyawan terhapus)'}
                        {row.reason && <span className="block max-w-56 truncate text-xs font-normal text-slate-500 dark:text-slate-400">{row.reason}</span>}
                      </TD>
                      <TD>{formatDate(row.date)}</TD>
                      <TD className={AMOUNT_COLS}>{formatNumber(row.hours)}</TD>
                      <TD className={AMOUNT_COLS}>{formatRupiah(row.ratePerHour)}</TD>
                      <TD className={AMOUNT_COLS}>{formatRupiah(row.amount)}</TD>
                      <TD><Badge status={row.status}>{statusLabel(row.status)}</Badge></TD>
                      {canManage && (
                        <TD>
                          {row.status === 'PENDING' && (
                            <div className="flex justify-end gap-1.5">
                              <Button size="sm" variant="outline" loading={decide.isPending && decide.variables?.id === row.id} onClick={() => void onDecide(row, 'APPROVED')}>
                                <Check className="h-3.5 w-3.5" /> Setujui
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => void onDecide(row, 'REJECTED')}>
                                <X className="h-3.5 w-3.5" /> Tolak
                              </Button>
                            </div>
                          )}
                        </TD>
                      )}
                    </TR>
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

function NewOvertimeForm({ employees, onClose, onCreated }: { employees: EmployeeLite[]; onClose: () => void; onCreated: () => void }) {
  const toast = useToast()
  const [employeeId, setEmployeeId] = useState('')
  const [date, setDate] = useState(todayISO())
  const [hours, setHours] = useState('')
  const [ratePerHour, setRatePerHour] = useState('')
  const [reason, setReason] = useState('')

  const create = useMutation({
    mutationFn: (payload: { employeeId: string; date: string; hours: number; ratePerHour: number; reason?: string }) =>
      api<OvertimeRow>('/hr/overtime', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: (res) => {
      toast.success('Pengajuan lembur dibuat', `${formatNumber(res.hours)} jam · ${formatRupiah(res.amount)} — menunggu persetujuan.`)
      onClose()
      onCreated()
    },
    onError: (e) => toast.error('Gagal mengajukan lembur', e.message),
  })

  const submit = () => {
    if (!employeeId) { toast.error('Karyawan wajib dipilih'); return }
    if (!date) { toast.error('Tanggal wajib diisi'); return }
    const h = Number(hours)
    const rate = Number(ratePerHour || '0')
    if (hours.trim() === '' || Number.isNaN(h) || h <= 0) { toast.error('Jam lembur harus lebih dari 0'); return }
    if (Number.isNaN(rate) || rate < 0) { toast.error('Tarif per jam tidak boleh negatif'); return }
    create.mutate({ employeeId, date, hours: h, ratePerHour: rate, reason: reason.trim() || undefined })
  }

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Ajukan Lembur</h3>
        <Button size="sm" variant="ghost" onClick={onClose}><X className="h-4 w-4" /> Tutup</Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Karyawan *">
          <Select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <option value="">— Pilih karyawan —</option>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.code} · {e.name}</option>)}
          </Select>
        </Field>
        <Field label="Tanggal *"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Jam *"><Input type="number" min={0} step="0.5" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="2" /></Field>
        <Field label="Tarif per Jam *"><Input type="number" min={0} value={ratePerHour} onChange={(e) => setRatePerHour(e.target.value)} placeholder="50000" /></Field>
        <Field label="Alasan"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Mis. closing stok" /></Field>
      </div>
      <div className="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
        <Button variant="outline" onClick={onClose}>Batal</Button>
        <Button loading={create.isPending} onClick={submit}>Ajukan</Button>
      </div>
    </Card>
  )
}

/** Card header lokal (judul + subjudul) tanpa border bawah. */
function CardHeaderLocal({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="px-5 pt-4">
      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
      {subtitle && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}
    </div>
  )
}
