'use client'

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useCan } from '@/lib/session'
import { Button, Card, CardHeader, PageHeader, ErrorState, Badge, TableSkeleton } from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { Blocks, CheckCircle2, Info } from 'lucide-react'

interface PackRow {
  key: string; name: string; description: string; status: string; enabled: boolean
}

export default function IndustryPacksPage() {
  const qc = useQueryClient()
  const can = useCan()
  const toast = useToast()
  const confirm = useConfirm()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['packs'],
    queryFn: () => api<{ items: PackRow[] }>('/packs'),
  })

  const toggle = useMutation({
    mutationFn: ({ packKey, enabled }: { packKey: string; enabled: boolean }) =>
      api('/packs', { method: 'POST', body: JSON.stringify({ packKey, enabled }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['packs'] })
      toast.success('Entitlement diperbarui', 'Status pack untuk tenant berhasil diubah.')
    },
    onError: (e) => toast.error('Gagal', e.message),
  })

  const onEnable = async (pack: PackRow) => {
    const okToGo = await confirm({
      title: `Aktifkan ${pack.name}`,
      message: 'Pack memakai core modul yang sama — aktifasi mengatur entitlement tenant. Aktifkan sekarang?',
      confirmLabel: 'Ya, aktifkan',
    })
    if (okToGo) toggle.mutate({ packKey: pack.key, enabled: true })
  }

  const onDisable = async (pack: PackRow) => {
    const okToGo = await confirm({
      title: `Nonaktifkan ${pack.name}`,
      message: 'Fitur pack akan disembunyikan dari tenant. Nonaktifkan sekarang?',
      confirmLabel: 'Ya, nonaktifkan',
      danger: true,
    })
    if (okToGo) toggle.mutate({ packKey: pack.key, enabled: false })
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Industry Packs"
        description="Perluas BusinessOS dengan modul spesifik industri — satu core, banyak industri"
      />

      <Card className="flex items-start gap-3 border-indigo-200 p-4 dark:border-indigo-900">
        <Info className="mt-0.5 h-4.5 w-4.5 shrink-0 text-indigo-500" />
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Pack memakai core modul yang sama — aktifasi mengatur entitlement tenant.
        </p>
      </Card>

      {isLoading && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i} className="p-5">
              <TableSkeleton rows={3} cols={1} />
            </Card>
          ))}
        </div>
      )}
      {error && <ErrorState message={error.message} onRetry={refetch} />}
      {data && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {data.items.map((pack) => (
            <Card key={pack.key} className={cn('flex flex-col', pack.enabled && 'border-emerald-300 dark:border-emerald-800')}>
              <CardHeader
                title={(
                  <span className="flex items-center gap-2">
                    <Blocks className={cn('h-4.5 w-4.5', pack.enabled ? 'text-emerald-500' : 'text-slate-400')} />
                    {pack.name}
                  </span>
                )}
              />
              <div className="flex flex-1 flex-col justify-between gap-4 p-5">
                <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">{pack.description}</p>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {pack.enabled && (
                      <Badge status="APPROVED"><span className="flex items-center gap-1"><CheckCircle2 className="h-3 w-3" /> Aktif</span></Badge>
                    )}
                    <Badge status={pack.status === 'AVAILABLE' ? 'CONFIRMED' : 'INACTIVE'}>
                      {pack.status === 'AVAILABLE' ? 'AVAILABLE' : 'Roadmap'}
                    </Badge>
                  </div>
                  {pack.status === 'AVAILABLE' ? (
                    can('settings.manage') ? (
                      pack.enabled ? (
                        <Button variant="outline" size="sm" loading={toggle.isPending && toggle.variables?.packKey === pack.key} onClick={() => onDisable(pack)}>
                          Nonaktifkan
                        </Button>
                      ) : (
                        <Button variant="primary" size="sm" loading={toggle.isPending && toggle.variables?.packKey === pack.key} onClick={() => onEnable(pack)}>
                          Aktifkan
                        </Button>
                      )
                    ) : (
                      <span className="text-xs text-slate-400">Butuh izin pengaturan</span>
                    )
                  ) : (
                    <span className="text-xs font-medium text-slate-400">Roadmap</span>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
