'use client'

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { Button, Card, CardHeader, PageHeader, ErrorState, EmptyState, Field, Input, Select, Table, THead, TH, TBody, TR, TD, Badge, TableSkeleton } from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { Lock, Unlock, BookCheck } from 'lucide-react'

interface PeriodRow {
  id: string; year: number; month: number; status: string
  closedAt: string | null; journalCount: number
}
interface AccountOption {
  id: string; code: string; name: string; type: string; isActive: boolean; isPostable: boolean
}

export default function FiscalPeriodsPage() {
  const qc = useQueryClient()
  const can = useCan()
  const toast = useToast()
  const confirm = useConfirm()
  const canPost = can('finance.journal.post')

  const [closingYear, setClosingYear] = useState(String(new Date().getFullYear() - 1))
  const [retainedAccountId, setRetainedAccountId] = useState('')

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['fiscal-periods'],
    queryFn: () => api<{ items: PeriodRow[] }>('/finance/periods'),
  })

  const accountingQ = useQuery({
    queryKey: ['settings-accounting'],
    queryFn: () => api<{ accounts: AccountOption[] }>('/settings/accounting'),
    enabled: canPost,
  })
  const equityAccounts = (accountingQ.data?.accounts ?? []).filter(
    (a) => a.type === 'EQUITY' && a.isActive && a.isPostable,
  )
  const effectiveRetainedId = retainedAccountId || equityAccounts[0]?.id || ''

  const act = useMutation({
    mutationFn: ({ year, month, action }: { year: number; month: number; action: 'close' | 'reopen' }) =>
      api('/finance/periods', { method: 'PUT', body: JSON.stringify({ year, month, action }) }),
    onSuccess: (_result, vars) => {
      qc.invalidateQueries({ queryKey: ['fiscal-periods'] })
      toast.success(vars.action === 'close' ? 'Periode ditutup' : 'Periode dibuka kembali',
        `Periode ${vars.year}-${String(vars.month).padStart(2, '0')} berhasil diperbarui.`)
    },
    onError: (e) => toast.error('Gagal', e.message),
  })

  const closeYear = useMutation({
    mutationFn: ({ year, retainedEarningsAccountId }: { year: number; retainedEarningsAccountId: string }) =>
      api<{ closingEntry: { code: string } }>('/finance/periods', {
        method: 'PUT',
        body: JSON.stringify({ action: 'close_year', year, retainedEarningsAccountId }),
      }),
    onSuccess: (res, vars) => {
      qc.invalidateQueries({ queryKey: ['fiscal-periods'] })
      qc.invalidateQueries({ queryKey: ['finance-reports'] })
      toast.success('Tutup buku tahunan berhasil', `Jurnal penutup ${res.closingEntry.code} untuk tahun ${vars.year} telah diposting.`)
    },
    onError: (e) => toast.error('Tutup buku tahunan gagal', e.message),
  })

  const onCloseYear = async () => {
    const yearNum = Number.parseInt(closingYear, 10)
    if (!Number.isInteger(yearNum) || yearNum < 2000 || yearNum > 2100 || !effectiveRetainedId) return
    const okToGo = await confirm({
      title: `Tutup Buku Tahun ${yearNum}`,
      message: `Posting jurnal penutup untuk menol-kan seluruh akun Pendapatan & Beban tahun ${yearNum} ke akun Laba Ditahan terpilih?`,
      confirmLabel: 'Ya, posting closing entry',
    })
    if (okToGo) {
      closeYear.mutate({ year: yearNum, retainedEarningsAccountId: effectiveRetainedId })
    }
  }

  const onClose = async (p: PeriodRow) => {
    const okToGo = await confirm({
      title: 'Tutup Periode',
      message: `Tutup periode ${p.year}-${String(p.month).padStart(2, '0')}? Transaksi dengan tanggal periode ini tidak bisa diposting lagi sebelum dibuka kembali.`,
      confirmLabel: 'Ya, tutup periode',
    })
    if (okToGo) act.mutate({ year: p.year, month: p.month, action: 'close' })
  }

  const onReopen = async (p: PeriodRow) => {
    const okToGo = await confirm({
      title: 'Buka Periode',
      message: `Buka kembali periode ${p.year}-${String(p.month).padStart(2, '0')} untuk posting transaksi?`,
      confirmLabel: 'Ya, buka periode',
    })
    if (okToGo) act.mutate({ year: p.year, month: p.month, action: 'reopen' })
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Periode Akuntansi"
        description="Tutup periode bulanan dan tutup buku akhir tahun fiskal agar laporan keuangan terkunci"
      />

      {canPost && (
        <Card>
          <CardHeader
            title="Tutup Buku Akhir Tahun (Closing Entry)"
            subtitle="Pindahkan laba/rugi bersih tahun fiskal ke akun Laba Ditahan (EQUITY)"
          />
          <div className="flex flex-wrap items-end gap-3 p-5">
            <Field label="Tahun Fiskal">
              <Input
                type="number"
                min={2000}
                max={2100}
                value={closingYear}
                onChange={(e) => setClosingYear(e.target.value)}
                className="w-32"
              />
            </Field>
            <Field label="Akun Laba Ditahan (EQUITY)">
              <Select
                value={effectiveRetainedId}
                onChange={(e) => setRetainedAccountId(e.target.value)}
                className="w-72"
              >
                {equityAccounts.length === 0 && <option value="">Tidak ada akun EQUITY</option>}
                {equityAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
                ))}
              </Select>
            </Field>
            <Button
              size="sm"
              loading={closeYear.isPending}
              disabled={!effectiveRetainedId}
              onClick={() => void onCloseYear()}
            >
              <BookCheck className="h-4 w-4" /> Posting Closing Entry
            </Button>
          </div>
        </Card>
      )}

      <Card>
        {isLoading && (
          <Table>
            <THead>
              <TR><TH>Periode</TH><TH>Status</TH><TH className="text-right">Jumlah Jurnal</TH><TH>Ditutup Pada</TH><TH /></TR>
            </THead>
            <TableSkeleton rows={8} cols={5} />
          </Table>
        )}
        {error && <ErrorState message={error.message} onRetry={refetch} />}
        {data && (data.items.length === 0
          ? <EmptyState title="Belum ada periode" description="Periode fiskal dibuat otomatis saat jurnal pertama diposting." />
          : (
            <Table>
              <THead>
                <TR><TH>Periode</TH><TH>Status</TH><TH className="text-right">Jumlah Jurnal</TH><TH>Ditutup Pada</TH><TH /></TR>
              </THead>
              <TBody>
                {data.items.map((p) => (
                  <TR key={p.id}>
                    <TD className="font-medium text-slate-900 dark:text-slate-100">
                      {p.year}-{String(p.month).padStart(2, '0')}
                    </TD>
                    <TD>
                      <Badge status={p.status === 'OPEN' ? 'ACTIVE' : 'INACTIVE'}>
                        {p.status === 'OPEN' ? 'Open' : 'Closed'}
                      </Badge>
                    </TD>
                    <TD className="text-right tabular-nums">{p.journalCount}</TD>
                    <TD>{p.closedAt ? formatDateTime(p.closedAt) : '—'}</TD>
                    <TD className="text-right">
                      {p.status === 'OPEN' && can('finance.journal.post') && (
                        <Button variant="outline" size="sm" loading={act.isPending && act.variables?.year === p.year && act.variables?.month === p.month} onClick={() => onClose(p)}>
                          <Lock className="h-3.5 w-3.5" /> Close
                        </Button>
                      )}
                      {p.status === 'CLOSED' && can('finance.journal.reverse') && (
                        <Button variant="outline" size="sm" loading={act.isPending && act.variables?.year === p.year && act.variables?.month === p.month} onClick={() => onReopen(p)}>
                          <Unlock className="h-3.5 w-3.5" /> Reopen
                        </Button>
                      )}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          ))}
      </Card>
    </div>
  )
}
