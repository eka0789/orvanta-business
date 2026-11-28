'use client'

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { Button, Card, PageHeader, ErrorState, EmptyState, Table, THead, TH, TBody, TR, TD, Badge, TableSkeleton } from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { Lock, Unlock } from 'lucide-react'

interface PeriodRow {
  id: string; year: number; month: number; status: string
  closedAt: string | null; journalCount: number
}

export default function FiscalPeriodsPage() {
  const qc = useQueryClient()
  const can = useCan()
  const toast = useToast()
  const confirm = useConfirm()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['fiscal-periods'],
    queryFn: () => api<{ items: PeriodRow[] }>('/finance/periods'),
  })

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
        description="Tutup periode bulanan setelah semua jurnal terposting agar laporan keuangan terkunci"
      />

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
