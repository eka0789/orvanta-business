'use client'

import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { useSession, useCan } from '@/lib/session'
import { formatNumber, formatDateTime, cn } from '@/lib/utils'
import { exportCsv } from '@/lib/export-csv'
import { exportExcel } from '@/lib/export-excel'
import {
  Button, Card, CardHeader, PageHeader, Input, Select, Field, Pagination,
  Table, THead, TH, TBody, TR, TD, Badge, TableSkeleton, Skeleton, EmptyState, ErrorState,
} from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { Building2, Users, Plus, ShieldCheck, History, BookOpen, Download, FileSpreadsheet, MapPin, Upload, Pencil } from 'lucide-react'

// ── Widened session shapes (read-only; /auth/me returns full company + tenant) ──
interface CompanyProfile {
  legalName: string
  brandName?: string | null
  taxId?: string | null
  address?: string | null
  city?: string | null
  province?: string | null
  country?: string | null
  phone?: string | null
  email?: string | null
  taxRatePercent?: string | number | null
}
interface TenantProfile {
  id: string
  name: string
  valuationMethod?: string
  aiEnabled?: boolean
  baseCurrency?: string
}

interface MemberRole { code: string; name: string }
interface Member {
  id: string
  email: string
  name: string
  isActive: boolean
  lastLoginAt: string | null
  roles: MemberRole[]
}
interface RoleRow { id: string; code: string; name: string; isSystem: boolean; _count: { users: number } }
interface UsersPayload { members: Member[]; roles: RoleRow[] }

/** Envelope `ok` selalu true — 409/404 dikirim sebagai data berisi `error`. */
interface UserWriteResult { id?: string; email?: string; updated?: boolean; error?: string }

const TABS = [
  { id: 'company', label: 'Perusahaan' },
  { id: 'branches', label: 'Cabang & Gudang', perm: 'settings.view' },
  { id: 'users', label: 'Pengguna & Peran', perm: 'users.manage' },
  { id: 'security', label: 'Keamanan Akun' },
  { id: 'audit', label: 'Audit Log', perm: 'settings.view' },
  { id: 'accounting', label: 'Akuntansi & Workflow', perm: 'settings.manage' },
  { id: 'import', label: 'Import Data', perm: 'settings.manage' },
] as const
type TabId = (typeof TABS)[number]['id']

const TAB_ICONS: Record<TabId, ReactNode> = {
  company: <Building2 className="mr-1.5 inline h-3.5 w-3.5" />,
  branches: <MapPin className="mr-1.5 inline h-3.5 w-3.5" />,
  users: <Users className="mr-1.5 inline h-3.5 w-3.5" />,
  security: <ShieldCheck className="mr-1.5 inline h-3.5 w-3.5" />,
  audit: <History className="mr-1.5 inline h-3.5 w-3.5" />,
  accounting: <BookOpen className="mr-1.5 inline h-3.5 w-3.5" />,
  import: <Upload className="mr-1.5 inline h-3.5 w-3.5" />,
}

const VALUATION_LABEL: Record<string, string> = {
  WAC: 'WAC (rata-rata tertimbang)',
  FIFO: 'FIFO (masuk pertama keluar pertama)',
}

export default function SettingsPage() {
  const can = useCan()
  const [tab, setTab] = useState<TabId>('company')

  const visibleTabs = TABS.filter((t) => !('perm' in t) || can(t.perm))

  return (
    <div>
      <PageHeader title="Pengaturan" description="Profil perusahaan, pengguna, keamanan akun, audit log, dan akuntansi" />

      <div className="mb-4 inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
              tab === t.id
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200',
            )}
          >
            {TAB_ICONS[t.id]}
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'company' && <CompanyTab />}
      {tab === 'branches' && <BranchesTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'security' && <SecurityTab />}
      {tab === 'audit' && <AuditLogTab />}
      {tab === 'accounting' && <AccountingWorkflowTab />}
      {tab === 'import' && <ImportTab />}
    </div>
  )
}

// ── Tab: Perusahaan ──
function CompanyTab() {
  const can = useCan()
  const toast = useToast()
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useSession()
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({
    legalName: '',
    brandName: '',
    taxId: '',
    address: '',
    city: '',
    province: '',
    phone: '',
    email: '',
    taxRatePercent: '11',
  })

  const saveCompany = useMutation({
    mutationFn: () => api('/companies', {
      method: 'PATCH',
      body: JSON.stringify({
        legalName: form.legalName.trim(),
        brandName: form.brandName.trim() || null,
        taxId: form.taxId.trim() || null,
        address: form.address.trim() || null,
        city: form.city.trim() || null,
        province: form.province.trim() || null,
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        taxRatePercent: Number(form.taxRatePercent || 0),
      }),
    }),
    onSuccess: () => {
      toast.success('Profil perusahaan diperbarui')
      setEditing(false)
      void qc.invalidateQueries({ queryKey: ['session'] })
    },
    onError: (e: Error) => toast.error('Gagal menyimpan profil', e.message),
  })

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Skeleton className="h-72 rounded-xl" />
        <Skeleton className="h-72 rounded-xl" />
      </div>
    )
  }
  if (error || !data) return <ErrorState message={error?.message} onRetry={refetch} />

  const company: CompanyProfile | null = data.company
  const tenant: TenantProfile | null = data.tenant

  const startEdit = () => {
    setForm({
      legalName: company?.legalName ?? tenant?.name ?? '',
      brandName: company?.brandName ?? '',
      taxId: company?.taxId ?? '',
      address: company?.address ?? '',
      city: company?.city ?? '',
      province: company?.province ?? '',
      phone: company?.phone ?? '',
      email: company?.email ?? '',
      taxRatePercent: String(company?.taxRatePercent ?? 11),
    })
    setEditing(true)
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Profil Perusahaan"
            subtitle="Data badan usaha terdaftar"
            action={can('settings.manage') && !editing ? (
              <Button variant="outline" size="sm" onClick={startEdit}>
                <Pencil className="h-3.5 w-3.5" /> Edit Profil
              </Button>
            ) : undefined}
          />
          {editing ? (
            <form
              className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault()
                saveCompany.mutate()
              }}
            >
              <div className="sm:col-span-2">
                <Field label="Nama Legal *">
                  <Input value={form.legalName} onChange={(e) => setForm({ ...form, legalName: e.target.value })} required minLength={2} />
                </Field>
              </div>
              <Field label="Nama Brand">
                <Input value={form.brandName} onChange={(e) => setForm({ ...form, brandName: e.target.value })} />
              </Field>
              <Field label="NPWP">
                <Input value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value })} />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Alamat">
                  <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
                </Field>
              </div>
              <Field label="Kota">
                <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
              </Field>
              <Field label="Provinsi">
                <Input value={form.province} onChange={(e) => setForm({ ...form, province: e.target.value })} />
              </Field>
              <Field label="Telepon">
                <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </Field>
              <Field label="Email">
                <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </Field>
              <Field label="Tarif PPN (%)">
                <Input type="number" min={0} max={100} step="0.5" value={form.taxRatePercent} onChange={(e) => setForm({ ...form, taxRatePercent: e.target.value })} />
              </Field>
              <div className="flex items-end justify-end gap-2 sm:col-span-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setEditing(false)}>Batal</Button>
                <Button type="submit" size="sm" loading={saveCompany.isPending}>Simpan Perubahan</Button>
              </div>
            </form>
          ) : (
            <dl className="space-y-2.5 p-5 text-sm">
              <InfoRow label="Nama legal" value={company?.legalName ?? '—'} />
              <InfoRow label="Nama brand" value={company?.brandName ?? '—'} />
              <InfoRow label="NPWP" value={company?.taxId ?? '—'} />
              <InfoRow label="Alamat" value={company?.address ?? '—'} />
              <InfoRow label="Kota" value={[company?.city, company?.province].filter(Boolean).join(', ') || '—'} />
              <InfoRow label="Negara" value={company?.country ?? '—'} />
              <InfoRow label="Telepon" value={company?.phone ?? '—'} />
              <InfoRow label="Email" value={company?.email ?? '—'} />
              <InfoRow
                label="Tarif PPN"
                value={company?.taxRatePercent !== undefined && company?.taxRatePercent !== null ? `${formatNumber(company.taxRatePercent)}%` : '—'}
              />
            </dl>
          )}
        </Card>

        <Card>
          <CardHeader title="Tenant" subtitle="Konfigurasi workspace" />
          <dl className="space-y-2.5 p-5 text-sm">
            <InfoRow label="Nama tenant" value={tenant?.name ?? '—'} />
            <InfoRow label="Metode valuasi persediaan" value={tenant?.valuationMethod ? (VALUATION_LABEL[tenant.valuationMethod] ?? tenant.valuationMethod) : '—'} />
            <InfoRow label="Mata uang dasar" value={tenant?.baseCurrency ?? 'IDR'} />
            <InfoRow label="Cabang aktif" value={data.branches.length > 0 ? data.branches.map((b) => b.name).join(', ') : '—'} />
          </dl>
        </Card>
      </div>
    </div>
  )
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="shrink-0 text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="text-right font-medium text-slate-800 dark:text-slate-200">{value}</dd>
    </div>
  )
}

// ── Tab: Pengguna & Peran ──
function UsersTab() {
  const qc = useQueryClient()
  const toast = useToast()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['users'],
    queryFn: () => api<UsersPayload>('/users'),
  })

  const patch = useMutation({
    mutationFn: (input: { membershipId: string; isActive?: boolean; roleCode?: string }) =>
      api<UserWriteResult>('/users', { method: 'PATCH', body: JSON.stringify(input) }),
    onSuccess: (res, vars) => {
      if (res.error === 'NOT_FOUND') { toast.error('Gagal memperbarui', 'Anggota tidak ditemukan.'); return }
      if (res.error === 'ROLE_NOT_FOUND') { toast.error('Gagal memperbarui', 'Role tidak ditemukan.'); return }
      qc.invalidateQueries({ queryKey: ['users'] })
      if (vars.isActive !== undefined) {
        toast.success(
          'Status pengguna diperbarui',
          vars.isActive ? 'Pengguna kini aktif.' : 'Pengguna dinonaktifkan; semua sesi aktifnya telah dicabut.',
        )
      } else if (vars.roleCode) {
        toast.success('Role diperbarui', `Role pengguna diubah menjadi ${vars.roleCode}.`)
      }
    },
    onError: (e) => toast.error('Gagal memperbarui pengguna', e.message),
  })

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Anggota Tenant" subtitle="Kelola status aktif dan role pengguna" />
        {isLoading ? (
          <Table>
            <THead>
              <TR><TH>Nama</TH><TH>Email</TH><TH>Role</TH><TH>Status</TH><TH>Login Terakhir</TH><TH className="text-right">Aksi</TH></TR>
            </THead>
            <TableSkeleton rows={5} cols={6} />
          </Table>
        ) : error ? (
          <ErrorState message={error.message} onRetry={refetch} />
        ) : !data || data.members.length === 0 ? (
          <EmptyState title="Belum ada anggota" description="Tambahkan pengguna melalui form di bawah." />
        ) : (
          <Table>
            <THead>
              <TR><TH>Nama</TH><TH>Email</TH><TH>Role</TH><TH>Status</TH><TH>Login Terakhir</TH><TH className="text-right">Aksi</TH></TR>
            </THead>
            <TBody>
              {data.members.map((m) => (
                <MemberRow key={m.id} member={m} roles={data.roles} busy={patch.isPending} onToggle={patch.mutate} />
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <AddUserForm roles={data?.roles ?? []} />
        <RolesCard roles={data?.roles ?? []} />
      </div>
    </div>
  )
}

// ── Baris anggota: konfirmasi toggle aktif + ubah role inline ──
function MemberRow({ member, roles, busy, onToggle }: {
  member: Member
  roles: RoleRow[]
  busy: boolean
  onToggle: (input: { membershipId: string; isActive?: boolean; roleCode?: string }) => void
}) {
  const confirm = useConfirm()

  const toggleActive = async () => {
    const deactivating = member.isActive
    const res = await confirm({
      title: deactivating ? 'Nonaktifkan pengguna?' : 'Aktifkan pengguna?',
      message: deactivating
        ? `${member.name} akan dinonaktifkan. Semua sesi aktifnya akan dicabut (logout paksa).`
        : `${member.name} akan diaktifkan kembali dan dapat login.`,
      danger: deactivating,
      confirmLabel: deactivating ? 'Ya, nonaktifkan' : 'Aktifkan',
    })
    if (res === null) return
    onToggle({ membershipId: member.id, isActive: !member.isActive })
  }

  return (
    <TR>
      <TD className="font-medium text-slate-900 dark:text-slate-100">{member.name}</TD>
      <TD>{member.email}</TD>
      <TD>
        <div className="flex flex-wrap items-center gap-1.5">
          {member.roles.length === 0 ? <span className="text-slate-400">—</span> : member.roles.map((r) => <Badge key={r.code}>{r.name}</Badge>)}
        </div>
        <Select
          aria-label="Ubah role"
          className="mt-1.5 w-44"
          value={member.roles[0]?.code ?? ''}
          disabled={busy}
          onChange={(e) => { if (e.target.value) onToggle({ membershipId: member.id, roleCode: e.target.value }) }}
        >
          {roles.length === 0 && <option value="">Memuat role...</option>}
          {roles.map((r) => <option key={r.code} value={r.code}>{r.code} — {r.name}</option>)}
        </Select>
      </TD>
      <TD>
        <Badge status={member.isActive ? 'ACTIVE' : 'INACTIVE'}>{member.isActive ? 'Aktif' : 'Nonaktif'}</Badge>
      </TD>
      <TD className="whitespace-nowrap">{formatDateTime(member.lastLoginAt)}</TD>
      <TD className="text-right">
        <Button
          variant={member.isActive ? 'outline' : 'secondary'}
          size="sm"
          disabled={busy}
          onClick={toggleActive}
        >
          {member.isActive ? 'Nonaktifkan' : 'Aktifkan'}
        </Button>
      </TD>
    </TR>
  )
}

// ── Form tambah pengguna ──
function AddUserForm({ roles }: { roles: RoleRow[] }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [roleCode, setRoleCode] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  const create = useMutation({
    mutationFn: (input: { email: string; name: string; password: string; roleCode: string }) =>
      api<UserWriteResult>('/users', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (res, vars) => {
      if (res.error === 'ALREADY_MEMBER') {
        toast.error('Email sudah terdaftar sebagai anggota')
        return
      }
      if (res.error === 'ROLE_NOT_FOUND') {
        toast.error('Role tidak ditemukan', `Role "${vars.roleCode}" tidak ada di tenant ini.`)
        return
      }
      qc.invalidateQueries({ queryKey: ['users'] })
      toast.success('Pengguna ditambahkan', `${vars.email} dapat login dengan password awal yang diberikan.`)
      setEmail(''); setName(''); setPassword(''); setRoleCode('')
    },
    onError: (e) => toast.error('Gagal menambah pengguna', e.message),
  })

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setLocalError(null)
    const chosen = roleCode || roles[0]?.code || ''
    if (!email.trim() || !name.trim()) { setLocalError('Email dan nama wajib diisi.'); return }
    if (password.length < 8) { setLocalError('Password minimal 8 karakter.'); return }
    if (!chosen) { setLocalError('Pilih role untuk pengguna baru.'); return }
    create.mutate({ email: email.trim(), name: name.trim(), password, roleCode: chosen })
  }

  return (
    <Card>
      <CardHeader title="Tambah Pengguna" subtitle="Buat akun baru dengan password awal dari admin" />
      <form className="grid grid-cols-1 gap-4 p-5" onSubmit={submit}>
        <Field label="Email *">
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nama@perusahaan.co.id" required />
        </Field>
        <Field label="Nama *">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nama lengkap" required minLength={2} />
        </Field>
        <Field label="Password awal (min. 8 karakter) *" error={localError ?? undefined}>
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Minimal 8 karakter" required minLength={8} />
        </Field>
        <Field label="Role *">
          <Select value={roleCode} onChange={(e) => setRoleCode(e.target.value)} required>
            <option value="">— Pilih role —</option>
            {roles.map((r) => <option key={r.code} value={r.code}>{r.code} — {r.name}</option>)}
          </Select>
        </Field>
        <div className="flex justify-end">
          <Button type="submit" loading={create.isPending}><Plus className="h-4 w-4" /> Tambah Pengguna</Button>
        </div>
      </form>
    </Card>
  )
}

// ── Ringkasan peran ──
function RolesCard({ roles }: { roles: RoleRow[] }) {
  return (
    <Card>
      <CardHeader title="Peran" subtitle="Role yang tersedia pada tenant ini" />
      {roles.length === 0 ? (
        <EmptyState title="Belum ada role" description="Role bawaan akan dibuat otomatis saat tenant dibuat." />
      ) : (
        <Table>
          <THead><TR><TH>Kode</TH><TH>Nama</TH><TH className="text-right">Pengguna</TH></TR></THead>
          <TBody>
            {roles.map((r) => (
              <TR key={r.id}>
                <TD className="font-medium text-slate-900 dark:text-slate-100">{r.code}</TD>
                <TD>{r.name}{r.isSystem ? <span className="ml-2 text-xs text-slate-400">(sistem)</span> : null}</TD>
                <TD className="text-right tabular-nums">{r._count.users}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </Card>
  )
}

// ── Tab: Keamanan Akun (MFA + Ubah Password) ──
interface MfaStatus {
  enabled: boolean
  secret?: string
  otpauthUrl?: string
}

function SecurityTab() {
  const toast = useToast()
  const qc = useQueryClient()
  const { data: mfa, isLoading, error, refetch } = useQuery({
    queryKey: ['auth-mfa'],
    queryFn: () => api<MfaStatus>('/auth/mfa'),
  })

  const [totpCode, setTotpCode] = useState('')
  const [disableCode, setDisableCode] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [pwError, setPwError] = useState<string | null>(null)

  const enableMfa = useMutation({
    mutationFn: (code: string) => api<{ enabled: boolean }>('/auth/mfa', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
    onSuccess: () => {
      toast.success('MFA aktif', 'Autentikasi dua faktor berhasil diaktifkan.')
      setTotpCode('')
      void qc.invalidateQueries({ queryKey: ['auth-mfa'] })
      void qc.invalidateQueries({ queryKey: ['session'] })
    },
    onError: (e: Error) => toast.error('Aktivasi MFA gagal', e.message),
  })

  const disableMfa = useMutation({
    mutationFn: (code: string) => api<{ enabled: boolean }>('/auth/mfa', {
      method: 'DELETE',
      body: JSON.stringify({ code }),
    }),
    onSuccess: () => {
      toast.success('MFA dinonaktifkan')
      setDisableCode('')
      void qc.invalidateQueries({ queryKey: ['auth-mfa'] })
      void qc.invalidateQueries({ queryKey: ['session'] })
    },
    onError: (e: Error) => toast.error('Gagal menonaktifkan MFA', e.message),
  })

  const changePassword = useMutation({
    mutationFn: () => api<{ changed: boolean }>('/auth/password', {
      method: 'PATCH',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
    onSuccess: () => {
      toast.success('Password diperbarui', 'Sesi perangkat lain otomatis dicabut.')
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setPwError(null)
    },
    onError: (e: Error) => toast.error('Gagal mengubah password', e.message),
  })

  const submitPassword = (e: React.FormEvent) => {
    e.preventDefault()
    if (newPassword.length < 8) {
      setPwError('Password baru minimal 8 karakter.')
      return
    }
    if (newPassword !== confirmPassword) {
      setPwError('Konfirmasi password tidak cocok.')
      return
    }
    setPwError(null)
    changePassword.mutate()
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader title="Autentikasi Dua Faktor (TOTP)" subtitle="Lindungi akun dengan aplikasi authenticator" />
        <div className="p-5">
          {isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : error ? (
            <ErrorState message={error.message} onRetry={refetch} />
          ) : mfa?.enabled ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <Badge status="ACTIVE">MFA Aktif</Badge>
                <span className="text-xs text-slate-500">Login memerlukan kode 6 digit dari aplikasi authenticator.</span>
              </div>
              <form
                className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800"
                onSubmit={(e) => {
                  e.preventDefault()
                  disableMfa.mutate(disableCode.trim())
                }}
              >
                <Field label="Masukkan kode TOTP untuk menonaktifkan MFA">
                  <Input
                    value={disableCode}
                    onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="6 digit kode"
                    maxLength={6}
                    required
                  />
                </Field>
                <Button type="submit" variant="danger" size="sm" loading={disableMfa.isPending} disabled={disableCode.length !== 6}>
                  Nonaktifkan MFA
                </Button>
              </form>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Tambahkan secret berikut ke Google Authenticator, Authy, atau 1Password, lalu masukkan kode 6 digit untuk mengaktifkan.
              </p>
              {mfa?.secret && (
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                  <p className="text-[11px] font-medium text-slate-500">Secret Key (Base32)</p>
                  <p className="mt-1 select-all font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">{mfa.secret}</p>
                  {mfa.otpauthUrl && (
                    <p className="mt-2 break-all text-[11px] text-slate-400">{mfa.otpauthUrl}</p>
                  )}
                </div>
              )}
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  enableMfa.mutate(totpCode.trim())
                }}
              >
                <Field label="Kode verifikasi 6 digit">
                  <Input
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    maxLength={6}
                    required
                  />
                </Field>
                <Button type="submit" size="sm" loading={enableMfa.isPending} disabled={totpCode.length !== 6}>
                  Aktifkan MFA
                </Button>
              </form>
            </div>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title="Ubah Password" subtitle="Password baru minimal 8 karakter" />
        <form className="space-y-4 p-5" onSubmit={submitPassword}>
          <Field label="Password Saat Ini">
            <Input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
          </Field>
          <Field label="Password Baru">
            <Input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} minLength={8} required />
          </Field>
          <Field label="Konfirmasi Password Baru" error={pwError ?? undefined}>
            <Input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} minLength={8} required />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" loading={changePassword.isPending}>Simpan Password Baru</Button>
          </div>
        </form>
      </Card>
    </div>
  )
}

// ── Tab: Audit Log ──
interface AuditLogRow {
  id: string
  action: string
  entity: string
  entityId: string | null
  diffJson: unknown
  createdAt: string
  user: { name: string; email: string } | null
}
interface AuditLogPayload {
  items: AuditLogRow[]
  pagination: ApiPagination
}

function AuditLogTab() {
  const toast = useToast()
  const [page, setPage] = useState(1)
  const [action, setAction] = useState('')
  const [entity, setEntity] = useState('')
  const [search, setSearch] = useState('')
  const [exporting, setExporting] = useState(false)

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['audit-logs', page, action, entity, search],
    queryFn: () => api<AuditLogPayload>(`/audit-logs${qs({ page, pageSize: 20, action, entity, search })}`),
  })

  const buildRows = () => ({
    headers: ['Waktu', 'Pengguna', 'Email', 'Aksi', 'Entitas', 'ID Entitas', 'Detail'],
    rows: (data?.items ?? []).map((row) => [
      formatDateTime(row.createdAt),
      row.user?.name ?? 'System',
      row.user?.email ?? '',
      row.action,
      row.entity,
      row.entityId ?? '',
      row.diffJson ? JSON.stringify(row.diffJson) : '',
    ]),
  })

  const handleCsv = () => {
    if (!data?.items.length) return
    const { headers, rows } = buildRows()
    exportCsv('audit-log', headers, rows)
  }

  const handleExcel = async () => {
    if (!data?.items.length) return
    setExporting(true)
    try {
      const { headers, rows } = buildRows()
      await exportExcel('audit-log', 'Audit Log', headers, rows)
      toast.success('Ekspor Excel berhasil')
    } catch (e) {
      toast.error('Ekspor Excel gagal', e instanceof Error ? e.message : 'Terjadi kesalahan')
    } finally {
      setExporting(false)
    }
  }

  return (
    <Card>
      <CardHeader
        title="Audit Trail"
        subtitle="Catatan aktivitas sensitif dan perubahan data"
        action={(
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={handleCsv} disabled={!data?.items.length}>
              <Download className="h-3.5 w-3.5" /> CSV
            </Button>
            <Button variant="outline" size="sm" onClick={() => void handleExcel()} disabled={!data?.items.length} loading={exporting}>
              <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
            </Button>
          </div>
        )}
      />
      <div className="flex flex-wrap gap-3 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
        <Input
          placeholder="Cari entitas, ID, atau pengguna..."
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1) }}
          className="w-64"
        />
        <Input
          placeholder="Filter aksi (mis. POST, UPDATE)"
          value={action}
          onChange={(e) => { setAction(e.target.value.toUpperCase()); setPage(1) }}
          className="w-44"
        />
        <Input
          placeholder="Filter entitas (mis. AccountMapping)"
          value={entity}
          onChange={(e) => { setEntity(e.target.value); setPage(1) }}
          className="w-48"
        />
      </div>

      {isLoading && <TableSkeleton rows={8} cols={5} />}
      {error && <ErrorState message={error.message} onRetry={refetch} />}
      {!isLoading && !error && data?.items.length === 0 && (
        <EmptyState title="Belum ada audit log" description="Aktivitas yang tercatat sesuai filter akan tampil di sini." />
      )}
      {data && data.items.length > 0 && (
        <>
          <Table>
            <THead>
              <TR><TH>Waktu</TH><TH>Pengguna</TH><TH>Aksi</TH><TH>Entitas</TH><TH>Detail</TH></TR>
            </THead>
            <TBody>
              {data.items.map((item) => (
                <TR key={item.id}>
                  <TD className="whitespace-nowrap text-xs text-slate-500">{formatDateTime(item.createdAt)}</TD>
                  <TD className="text-xs">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{item.user?.name ?? 'System'}</div>
                    {item.user?.email && <div className="text-slate-400">{item.user.email}</div>}
                  </TD>
                  <TD><Badge status={item.action}>{item.action}</Badge></TD>
                  <TD className="text-xs">
                    <span className="font-medium text-slate-900 dark:text-slate-100">{item.entity}</span>
                    {item.entityId && <span className="ml-1 font-mono text-[11px] text-slate-400">#{item.entityId.slice(0, 8)}</span>}
                  </TD>
                  <TD className="max-w-xs truncate font-mono text-[11px] text-slate-500">
                    {item.diffJson ? JSON.stringify(item.diffJson) : '—'}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination
            page={data.pagination.page}
            pageSize={data.pagination.pageSize}
            total={data.pagination.total}
            onPageChange={setPage}
          />
        </>
      )}
    </Card>
  )
}

// ── Tab: Akuntansi & Workflow Approval ──
interface AccountItem { id: string; code: string; name: string; type: string; isActive: boolean; isPostable: boolean }
interface AccountMappingItem { id: string; key: string; accountId: string; account: { id: string; code: string; name: string; type: string } }
interface AccountingPayload { accounts: AccountItem[]; mappings: AccountMappingItem[]; availableKeys: string[] }

interface WorkflowStepItem { level: number; name: string; approverRoleCode: string; minAmount: string | number; maxAmount: string | number | null }
interface WorkflowItem { id: string; documentType: string; name: string; isActive: boolean; steps: WorkflowStepItem[] }
interface WorkflowsPayload {
  workflows: WorkflowItem[]
  roles: { code: string; name: string }[]
  documentTypes: string[]
}

function AccountingWorkflowTab() {
  const toast = useToast()
  const qc = useQueryClient()

  const accountingQ = useQuery({
    queryKey: ['settings-accounting'],
    queryFn: () => api<AccountingPayload>('/settings/accounting'),
  })
  const workflowsQ = useQuery({
    queryKey: ['settings-workflows'],
    queryFn: () => api<WorkflowsPayload>('/settings/workflows'),
  })

  const [selectedMappingKey, setSelectedMappingKey] = useState('')
  const [selectedAccountId, setSelectedAccountId] = useState('')

  const [newCode, setNewCode] = useState('')
  const [newName, setNewName] = useState('')
  const [newType, setNewType] = useState<'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE'>('EXPENSE')

  const [wfDocType, setWfDocType] = useState('PURCHASE_REQUEST')
  const [wfName, setWfName] = useState('Persetujuan Dokumen')
  const [wfActive, setWfActive] = useState(true)
  const [wfRoleCode, setWfRoleCode] = useState('')
  const [wfMinAmount, setWfMinAmount] = useState('0')

  const saveMapping = useMutation({
    mutationFn: () => api('/settings/accounting', {
      method: 'PUT',
      body: JSON.stringify({ key: selectedMappingKey, accountId: selectedAccountId }),
    }),
    onSuccess: () => {
      toast.success('Mapping COA disimpan')
      setSelectedMappingKey('')
      setSelectedAccountId('')
      void qc.invalidateQueries({ queryKey: ['settings-accounting'] })
    },
    onError: (e: Error) => toast.error('Gagal menyimpan mapping', e.message),
  })

  const createAccount = useMutation({
    mutationFn: () => api('/settings/accounting', {
      method: 'POST',
      body: JSON.stringify({ code: newCode.trim(), name: newName.trim(), type: newType, isPostable: true }),
    }),
    onSuccess: () => {
      toast.success('Akun COA ditambahkan')
      setNewCode('')
      setNewName('')
      void qc.invalidateQueries({ queryKey: ['settings-accounting'] })
    },
    onError: (e: Error) => toast.error('Gagal menambah akun', e.message),
  })

  const saveWorkflow = useMutation({
    mutationFn: () => api('/settings/workflows', {
      method: 'PUT',
      body: JSON.stringify({
        documentType: wfDocType,
        name: wfName.trim() || `Approval ${wfDocType}`,
        isActive: wfActive,
        steps: [
          {
            level: 1,
            name: 'Persetujuan Level 1',
            approverRoleCode: wfRoleCode || workflowsQ.data?.roles[0]?.code || 'FINANCE_MANAGER',
            minAmount: Number(wfMinAmount || 0),
            maxAmount: null,
          },
        ],
      }),
    }),
    onSuccess: () => {
      toast.success('Workflow approval disimpan')
      void qc.invalidateQueries({ queryKey: ['settings-workflows'] })
    },
    onError: (e: Error) => toast.error('Gagal menyimpan workflow', e.message),
  })

  const postableAccounts = (accountingQ.data?.accounts ?? []).filter((a) => a.isActive && a.isPostable)

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <CardHeader title="Mapping Akun Otomatis (COA)" subtitle="Akun default untuk jurnal otomatis penjualan, pembelian, kas, dan persediaan" />
            {accountingQ.isLoading ? (
              <TableSkeleton rows={6} cols={3} />
            ) : accountingQ.error ? (
              <ErrorState message={accountingQ.error.message} onRetry={accountingQ.refetch} />
            ) : (
              <>
                <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 p-4 dark:border-slate-800">
                  <Field label="Kunci Mapping">
                    <Select value={selectedMappingKey} onChange={(e) => setSelectedMappingKey(e.target.value)} className="w-56">
                      <option value="">— Pilih kunci —</option>
                      {(accountingQ.data?.availableKeys ?? []).map((k) => <option key={k} value={k}>{k}</option>)}
                    </Select>
                  </Field>
                  <Field label="Akun COA Tujuan">
                    <Select value={selectedAccountId} onChange={(e) => setSelectedAccountId(e.target.value)} className="w-72">
                      <option value="">— Pilih akun —</option>
                      {postableAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
                    </Select>
                  </Field>
                  <Button
                    size="sm"
                    loading={saveMapping.isPending}
                    disabled={!selectedMappingKey || !selectedAccountId}
                    onClick={() => saveMapping.mutate()}
                  >
                    Simpan Mapping
                  </Button>
                </div>
                <Table>
                  <THead><TR><TH>Kunci</TH><TH>Kode Akun</TH><TH>Nama Akun</TH></TR></THead>
                  <TBody>
                    {(accountingQ.data?.mappings ?? []).map((m) => (
                      <TR key={m.id}>
                        <TD className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100">{m.key}</TD>
                        <TD className="font-mono text-xs">{m.account.code}</TD>
                        <TD>{m.account.name}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </>
            )}
          </Card>
        </div>

        <Card>
          <CardHeader title="Tambah Akun COA" subtitle="Akun baru siap diposting pada jurnal" />
          <form
            className="space-y-4 p-5"
            onSubmit={(e) => {
              e.preventDefault()
              createAccount.mutate()
            }}
          >
            <Field label="Kode Akun *">
              <Input value={newCode} onChange={(e) => setNewCode(e.target.value)} placeholder="mis. 6210" required minLength={2} />
            </Field>
            <Field label="Nama Akun *">
              <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="mis. Beban Logistik" required minLength={2} />
            </Field>
            <Field label="Tipe Akun *">
              <Select value={newType} onChange={(e) => setNewType(e.target.value as typeof newType)}>
                <option value="ASSET">ASSET (Aset)</option>
                <option value="LIABILITY">LIABILITY (Liabilitas)</option>
                <option value="EQUITY">EQUITY (Ekuitas)</option>
                <option value="REVENUE">REVENUE (Pendapatan)</option>
                <option value="EXPENSE">EXPENSE (Beban)</option>
              </Select>
            </Field>
            <Button type="submit" loading={createAccount.isPending} className="w-full">
              <Plus className="h-4 w-4" /> Tambah Akun COA
            </Button>
          </form>
        </Card>
      </div>

      <Card>
        <CardHeader title="Aturan Approval Workflow" subtitle="Atur dokumen yang memerlukan persetujuan bertingkat" />
        {workflowsQ.isLoading ? (
          <TableSkeleton rows={4} cols={4} />
        ) : workflowsQ.error ? (
          <ErrorState message={workflowsQ.error.message} onRetry={workflowsQ.refetch} />
        ) : (
          <div className="space-y-4 p-5">
            <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800 md:grid-cols-5">
              <Field label="Tipe Dokumen">
                <Select value={wfDocType} onChange={(e) => setWfDocType(e.target.value)}>
                  {(workflowsQ.data?.documentTypes ?? []).map((dt) => <option key={dt} value={dt}>{dt}</option>)}
                </Select>
              </Field>
              <Field label="Nama Aturan">
                <Input value={wfName} onChange={(e) => setWfName(e.target.value)} />
              </Field>
              <Field label="Role Approver Level 1">
                <Select value={wfRoleCode || workflowsQ.data?.roles[0]?.code || ''} onChange={(e) => setWfRoleCode(e.target.value)}>
                  {(workflowsQ.data?.roles ?? []).map((r) => <option key={r.code} value={r.code}>{r.code} — {r.name}</option>)}
                </Select>
              </Field>
              <Field label="Minimal Nilai (Rp)">
                <Input type="number" min={0} value={wfMinAmount} onChange={(e) => setWfMinAmount(e.target.value)} />
              </Field>
              <div className="flex items-end justify-between gap-2">
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <input type="checkbox" checked={wfActive} onChange={(e) => setWfActive(e.target.checked)} />
                  Aktif
                </label>
                <Button size="sm" loading={saveWorkflow.isPending} onClick={() => saveWorkflow.mutate()}>
                  Simpan Aturan
                </Button>
              </div>
            </div>

            {(workflowsQ.data?.workflows ?? []).length === 0 ? (
              <EmptyState title="Belum ada workflow kustom" description="Simpan aturan di atas untuk mengaktifkan approval dokumen." />
            ) : (
              <Table>
                <THead><TR><TH>Tipe Dokumen</TH><TH>Nama</TH><TH>Status</TH><TH>Steps</TH></TR></THead>
                <TBody>
                  {(workflowsQ.data?.workflows ?? []).map((wf) => (
                    <TR key={wf.id}>
                      <TD className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100">{wf.documentType}</TD>
                      <TD>{wf.name}</TD>
                      <TD><Badge status={wf.isActive ? 'ACTIVE' : 'INACTIVE'}>{wf.isActive ? 'Aktif' : 'Nonaktif'}</Badge></TD>
                      <TD className="text-xs text-slate-500">
                        {wf.steps.map((s) => `L${s.level}: ${s.approverRoleCode} (>= ${formatNumber(Number(s.minAmount))})`).join(' → ')}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </div>
        )}
      </Card>
    </div>
  )
}

// ── Tab: Cabang & Gudang ──
interface BranchRow {
  id: string
  code: string
  name: string
  address: string | null
  isCentral: boolean
  isActive: boolean
  warehouses: { id: string; code: string; name: string; isActive: boolean }[]
}

function BranchesTab() {
  const can = useCan()
  const canManage = can('settings.manage')
  const toast = useToast()
  const qc = useQueryClient()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['branches-list'],
    queryFn: () => api<{ items: BranchRow[] }>('/branches'),
  })

  const [bCode, setBCode] = useState('')
  const [bName, setBName] = useState('')
  const [bAddress, setBAddress] = useState('')

  const [wBranchId, setWBranchId] = useState('')
  const [wCode, setWCode] = useState('')
  const [wName, setWName] = useState('')

  const createBranch = useMutation({
    mutationFn: () => api('/branches', {
      method: 'POST',
      body: JSON.stringify({ code: bCode.trim(), name: bName.trim(), address: bAddress.trim() || null }),
    }),
    onSuccess: () => {
      toast.success('Cabang berhasil ditambahkan')
      setBCode('')
      setBName('')
      setBAddress('')
      void qc.invalidateQueries({ queryKey: ['branches-list'] })
      void qc.invalidateQueries({ queryKey: ['session'] })
    },
    onError: (e: Error) => toast.error('Gagal menambah cabang', e.message),
  })

  const createWarehouse = useMutation({
    mutationFn: () => api('/branches', {
      method: 'PATCH',
      body: JSON.stringify({
        branchId: wBranchId || data?.items[0]?.id,
        code: wCode.trim(),
        name: wName.trim(),
      }),
    }),
    onSuccess: () => {
      toast.success('Gudang berhasil ditambahkan')
      setWCode('')
      setWName('')
      void qc.invalidateQueries({ queryKey: ['branches-list'] })
      void qc.invalidateQueries({ queryKey: ['master-data'] })
    },
    onError: (e: Error) => toast.error('Gagal menambah gudang', e.message),
  })

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Daftar Cabang & Gudang" subtitle="Lokasi operasional serta gudang penyimpanan stok" />
        {isLoading ? (
          <TableSkeleton rows={4} cols={4} />
        ) : error ? (
          <ErrorState message={error.message} onRetry={refetch} />
        ) : !data?.items.length ? (
          <EmptyState title="Belum ada cabang" description="Tambahkan cabang pertama untuk mulai mengelola gudang." />
        ) : (
          <Table>
            <THead><TR><TH>Kode</TH><TH>Nama Cabang</TH><TH>Alamat</TH><TH>Gudang</TH><TH>Status</TH></TR></THead>
            <TBody>
              {data.items.map((b) => (
                <TR key={b.id}>
                  <TD className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100">
                    {b.code} {b.isCentral && <Badge status="ACTIVE">Pusat</Badge>}
                  </TD>
                  <TD className="font-medium">{b.name}</TD>
                  <TD className="text-xs text-slate-500">{b.address ?? '—'}</TD>
                  <TD className="text-xs">
                    {b.warehouses.length === 0 ? '—' : b.warehouses.map((w) => `${w.code} (${w.name})`).join(', ')}
                  </TD>
                  <TD><Badge status={b.isActive ? 'ACTIVE' : 'INACTIVE'}>{b.isActive ? 'Aktif' : 'Nonaktif'}</Badge></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      {canManage && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="Tambah Cabang Baru" subtitle="Sesuai kuota cabang pada paket langganan" />
            <form
              className="space-y-3 p-5"
              onSubmit={(e) => {
                e.preventDefault()
                createBranch.mutate()
              }}
            >
              <Field label="Kode Cabang *"><Input value={bCode} onChange={(e) => setBCode(e.target.value)} placeholder="mis. B04" required minLength={2} /></Field>
              <Field label="Nama Cabang *"><Input value={bName} onChange={(e) => setBName(e.target.value)} placeholder="mis. Cabang Bandung" required minLength={2} /></Field>
              <Field label="Alamat"><Input value={bAddress} onChange={(e) => setBAddress(e.target.value)} placeholder="Jl. Soekarno Hatta..." /></Field>
              <Button type="submit" size="sm" loading={createBranch.isPending}><Plus className="h-4 w-4" /> Tambah Cabang</Button>
            </form>
          </Card>

          <Card>
            <CardHeader title="Tambah Gudang" subtitle="Tambahkan gudang baru ke salah satu cabang" />
            <form
              className="space-y-3 p-5"
              onSubmit={(e) => {
                e.preventDefault()
                createWarehouse.mutate()
              }}
            >
              <Field label="Cabang *">
                <Select value={wBranchId || data?.items[0]?.id || ''} onChange={(e) => setWBranchId(e.target.value)}>
                  {(data?.items ?? []).map((b) => <option key={b.id} value={b.id}>{b.code} — {b.name}</option>)}
                </Select>
              </Field>
              <Field label="Kode Gudang *"><Input value={wCode} onChange={(e) => setWCode(e.target.value)} placeholder="mis. WH-04" required minLength={2} /></Field>
              <Field label="Nama Gudang *"><Input value={wName} onChange={(e) => setWName(e.target.value)} placeholder="mis. Gudang Bandung" required minLength={2} /></Field>
              <Button type="submit" size="sm" loading={createWarehouse.isPending} disabled={!data?.items.length}><Plus className="h-4 w-4" /> Tambah Gudang</Button>
            </form>
          </Card>
        </div>
      )}
    </div>
  )
}

// ── Tab: Import Data Massal (CSV / Excel) ──
interface ImportResult {
  entity: string
  totalRows: number
  created: number
  updated: number
  failed: number
  errors: { row: number; message: string }[]
}

const IMPORT_TEMPLATES: Record<'products' | 'customers' | 'suppliers', { headers: string[]; sample: (string | number)[] }> = {
  products: {
    headers: ['code', 'name', 'type', 'baseUnitCode', 'categoryCode', 'defaultPrice', 'minStock', 'reorderPoint'],
    sample: ['SKU-100', 'Contoh Produk Baru', 'GOODS', 'PCS', 'UMUM', 25000, 10, 20],
  },
  customers: {
    headers: ['code', 'name', 'email', 'phone', 'city', 'address', 'creditLimit', 'paymentTermDays'],
    sample: ['C-100', 'PT Pelanggan Baru', 'purchasing@pelanggan.co.id', '08123456789', 'Jakarta', 'Jl. Sudirman 10', 25000000, 30],
  },
  suppliers: {
    headers: ['code', 'name', 'email', 'phone', 'address', 'paymentTermDays'],
    sample: ['S-100', 'PT Pemasok Nusantara', 'sales@pemasok.co.id', '0215551234', 'Bekasi', 30],
  },
}

function ImportTab() {
  const toast = useToast()
  const qc = useQueryClient()
  const [entity, setEntity] = useState<'products' | 'customers' | 'suppliers'>('products')
  const [file, setFile] = useState<File | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)

  const runImport = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error('Pilih file CSV atau XLSX terlebih dahulu')
      const fd = new FormData()
      fd.append('entity', entity)
      fd.append('file', file)
      const res = await fetch('/api/v1/imports', {
        method: 'POST',
        credentials: 'same-origin',
        body: fd,
      })
      const json = (await res.json()) as { ok?: boolean; data?: ImportResult; error?: { message?: string } }
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error?.message ?? 'Import gagal')
      }
      return json.data
    },
    onSuccess: (res) => {
      setResult(res)
      setFile(null)
      toast.success('Import selesai', `Dibuat: ${res.created}, Diperbarui: ${res.updated}, Gagal: ${res.failed}`)
      void qc.invalidateQueries({ queryKey: ['master-data'] })
      void qc.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (e: Error) => toast.error('Import gagal', e.message),
  })

  const downloadTemplate = () => {
    const tpl = IMPORT_TEMPLATES[entity]
    exportCsv(`template-${entity}`, tpl.headers, [tpl.sample])
  }

  return (
    <Card>
      <CardHeader
        title="Import Data Massal (CSV / Excel)"
        subtitle="Migrasi cepat produk, pelanggan, atau supplier (maks. 500 baris per unggahan)"
        action={(
          <Button variant="outline" size="sm" onClick={downloadTemplate}>
            <Download className="h-3.5 w-3.5" /> Unduh Template CSV
          </Button>
        )}
      />
      <div className="space-y-5 p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Target Data">
            <Select value={entity} onChange={(e) => { setEntity(e.target.value as typeof entity); setResult(null) }}>
              <option value="products">Produk & SKU</option>
              <option value="customers">Pelanggan</option>
              <option value="suppliers">Supplier / Pemasok</option>
            </Select>
          </Field>
          <Field label="File (.csv atau .xlsx)">
            <Input type="file" accept=".csv,.xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Field>
        </div>

        <div className="flex items-center justify-between">
          <p className="text-xs text-slate-500">Kode yang sudah ada akan diperbarui (upsert by code).</p>
          <Button size="sm" loading={runImport.isPending} disabled={!file} onClick={() => runImport.mutate()}>
            <Upload className="h-4 w-4" /> Jalankan Import
          </Button>
        </div>

        {result && (
          <div className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
            <div className="flex flex-wrap gap-4 text-sm">
              <span>Total Baris: <strong>{result.totalRows}</strong></span>
              <span className="text-emerald-600">Dibuat: <strong>{result.created}</strong></span>
              <span className="text-indigo-600">Diperbarui: <strong>{result.updated}</strong></span>
              <span className="text-rose-600">Gagal: <strong>{result.failed}</strong></span>
            </div>
            {result.errors.length > 0 && (
              <ul className="max-h-40 space-y-1 overflow-y-auto text-xs text-rose-600">
                {result.errors.map((err, idx) => (
                  <li key={`${err.row}-${idx}`}>Baris {err.row}: {err.message}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Card>
  )
}
