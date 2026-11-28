'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, X } from 'lucide-react'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { useCan } from '@/lib/session'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import {
  Button, Card, PageHeader, ErrorState, EmptyState, Input, Field,
  Table, THead, TH, TBody, TR, TD, Badge, Pagination, TableSkeleton, statusLabel,
} from '@/components/ui'

// ── Bentuk data API (/api/v1/departments — perm settings.view / settings.manage) ──
interface DepartmentRow {
  id: string
  code: string
  name: string
  isActive: boolean
  _count: { employees: number }
}
interface DepartmentList { items: DepartmentRow[]; pagination: ApiPagination }
interface CreateResult { id: string; code: string; error?: string }

export default function DepartmentsPage() {
  const can = useCan()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [showForm, setShowForm] = useState(false)

  const canView = can('settings.view')
  const canManage = can('settings.manage')

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['departments', page],
    queryFn: () => api<DepartmentList>(`/departments${qs({ page, pageSize: 20 })}`),
    enabled: canView,
  })

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['departments'] })
    void qc.invalidateQueries({ queryKey: ['hr-ops-employees'] })
  }

  if (!canView) return <ErrorState message="Anda tidak memiliki akses melihat departemen" />

  return (
    <div>
      <PageHeader
        title="Departemen"
        description="Struktur organisasi perusahaan — karyawan dapat dikaitkan ke departemen"
        action={canManage ? (
          <Button onClick={() => setShowForm((v) => !v)}>
            {showForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />} Departemen Baru
          </Button>
        ) : undefined}
      />

      {canManage && showForm && (
        <NewDepartmentForm onClose={() => setShowForm(false)} onCreated={invalidate} />
      )}

      <Card>
        {isLoading && (
          <Table>
            <THead><TR><TH>Kode</TH><TH>Nama</TH><TH className="text-right">Karyawan</TH><TH>Status</TH>{canManage && <TH></TH>}</TR></THead>
            <TableSkeleton rows={5} cols={canManage ? 5 : 4} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? (
            <EmptyState
              title="Belum ada departemen"
              description="Buat departemen untuk mengelompokkan karyawan."
              action={canManage ? <Button size="sm" onClick={() => setShowForm(true)}><Plus className="h-3.5 w-3.5" /> Departemen Baru</Button> : undefined}
            />
          )
          : (
            <>
              <Table>
                <THead><TR><TH>Kode</TH><TH>Nama</TH><TH className="text-right">Karyawan</TH><TH>Status</TH>{canManage && <TH></TH>}</TR></THead>
                <TBody>
                  {data.items.map((row) => (
                    <DepartmentRowView key={row.id} row={row} canManage={canManage} onChanged={invalidate} />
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

/** Baris departemen: edit nama inline + aktif/nonaktif. */
function DepartmentRowView({ row, canManage, onChanged }: { row: DepartmentRow; canManage: boolean; onChanged: () => void }) {
  const toast = useToast()
  const confirm = useConfirm()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(row.name)

  const patch = useMutation({
    mutationFn: (input: { name?: string; isActive?: boolean }) =>
      api<DepartmentRow>('/departments', { method: 'PATCH', body: JSON.stringify({ id: row.id, ...input }) }),
    onSuccess: () => {
      toast.success('Departemen diperbarui', row.code)
      setEditing(false)
      onChanged()
    },
    onError: (e) => toast.error('Gagal memperbarui departemen', e.message),
  })

  const toggleActive = async () => {
    if (row.isActive) {
      const answer = await confirm({
        title: `Nonaktifkan departemen ${row.code}?`,
        message: 'Departemen nonaktif tidak dapat dipilih untuk data baru; karyawan yang terhubung tidak terpengaruh.',
        danger: true,
        confirmLabel: 'Nonaktifkan',
      })
      if (!answer) return
    }
    patch.mutate({ isActive: !row.isActive })
  }

  return (
    <TR>
      <TD className="font-medium text-slate-900 dark:text-slate-100">{row.code}</TD>
      <TD>
        {editing
          ? <Input value={name} onChange={(e) => setName(e.target.value)} className="min-w-40" />
          : row.name}
      </TD>
      <TD className="text-right tabular-nums">{row._count.employees}</TD>
      <TD><Badge status={row.isActive ? 'ACTIVE' : 'INACTIVE'}>{statusLabel(row.isActive ? 'ACTIVE' : 'INACTIVE')}</Badge></TD>
      {canManage && (
        <TD>
          {editing ? (
            <div className="flex items-center gap-1.5">
              <Button size="sm" loading={patch.isPending} onClick={() => {
                if (name.trim().length < 2) { toast.error('Nama minimal 2 karakter'); return }
                patch.mutate({ name: name.trim() })
              }}>Simpan</Button>
              <Button size="sm" variant="ghost" onClick={() => { setEditing(false); setName(row.name) }}>Batal</Button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                <Pencil className="h-3.5 w-3.5" /> Edit
              </Button>
              <Button size="sm" variant="ghost" loading={patch.isPending} onClick={() => void toggleActive()}>
                {row.isActive ? 'Nonaktifkan' : 'Aktifkan'}
              </Button>
            </div>
          )}
        </TD>
      )}
    </TR>
  )
}

/** Form departemen baru (kode + nama). */
function NewDepartmentForm({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const toast = useToast()
  const [code, setCode] = useState('')
  const [name, setName] = useState('')

  const create = useMutation({
    mutationFn: (payload: { code: string; name: string }) =>
      api<CreateResult>('/departments', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: (res) => {
      if (res.error === 'CODE_EXISTS') {
        toast.error('Kode sudah digunakan', 'Kode departemen tersebut sudah terdaftar — gunakan kode lain.')
        return
      }
      toast.success('Departemen ditambahkan', res.code)
      onClose()
      onCreated()
    },
    onError: (e) => toast.error('Gagal menambah departemen', e.message),
  })

  const submit = () => {
    if (code.trim().length < 2) { toast.error('Kode minimal 2 karakter'); return }
    if (name.trim().length < 2) { toast.error('Nama minimal 2 karakter'); return }
    create.mutate({ code: code.trim(), name: name.trim() })
  }

  return (
    <Card className="mb-6 p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Departemen Baru</h3>
        <Button size="sm" variant="ghost" onClick={onClose}><X className="h-4 w-4" /> Tutup</Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Kode *"><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="OPS" /></Field>
        <Field label="Nama *"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Operasional" /></Field>
      </div>
      <div className="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
        <Button variant="outline" onClick={onClose}>Batal</Button>
        <Button loading={create.isPending} onClick={submit}>Simpan Departemen</Button>
      </div>
    </Card>
  )
}
