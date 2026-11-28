'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useSession, useCan } from '@/lib/session'
import { formatNumber, formatDateTime, cn } from '@/lib/utils'
import {
  Button, Card, CardHeader, PageHeader, Input, Select, Field,
  Table, THead, TH, TBody, TR, TD, Badge, TableSkeleton, Skeleton, EmptyState, ErrorState,
} from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { Building2, Users, Plus } from 'lucide-react'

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
  { id: 'users', label: 'Pengguna & Peran', perm: 'users.manage' },
] as const
type TabId = (typeof TABS)[number]['id']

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
      <PageHeader title="Pengaturan" description="Profil perusahaan, pengguna, dan peran" />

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
            {t.id === 'company' ? <Building2 className="mr-1.5 inline h-3.5 w-3.5" /> : <Users className="mr-1.5 inline h-3.5 w-3.5" />}
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'company' ? <CompanyTab /> : <UsersTab />}
    </div>
  )
}

// ── Tab: Perusahaan ──
function CompanyTab() {
  const { data, isLoading, error, refetch } = useSession()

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
  const tenant: TenantProfile = data.tenant

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Profil Perusahaan" subtitle="Data badan usaha terdaftar" />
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
        </Card>

        <Card>
          <CardHeader title="Tenant" subtitle="Konfigurasi workspace" />
          <dl className="space-y-2.5 p-5 text-sm">
            <InfoRow label="Nama tenant" value={tenant.name} />
            <InfoRow label="Metode valuasi persediaan" value={tenant.valuationMethod ? (VALUATION_LABEL[tenant.valuationMethod] ?? tenant.valuationMethod) : '—'} />
            <InfoRow label="Mata uang dasar" value={tenant.baseCurrency ?? 'IDR'} />
            <InfoRow label="Cabang aktif" value={data.branches.length > 0 ? data.branches.map((b) => b.name).join(', ') : '—'} />
          </dl>
        </Card>
      </div>

      <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        Perubahan profil perusahaan: backlog.
      </p>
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
