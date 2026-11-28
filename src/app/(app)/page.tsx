'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts'
import { api, qs } from '@/lib/api'
import { formatRupiah, formatNumber, formatDate } from '@/lib/utils'

import { Card, CardHeader, StatCard, ErrorState, Badge, Table, THead, TH, TBody, TR, TD, EmptyState, Select, Skeleton } from '@/components/ui'
import { AlertTriangle, ArrowUpRight } from 'lucide-react'

interface Summary {
  period: { from: string; to: string }
  revenue: string; revenuePrev: string; revenueChangePercent: string
  netProfit: string; netProfitPrev: string; netProfitChangePercent: string
  grossMarginPercent: string; operatingExpense: string
  cashBalance: string
  cashAccounts: { code: string; name: string; subtype: string; balance: string }[]
  outstandingReceivables: string; outstandingPayables: string
  inventoryValuation: string
  lowStock: { code: string; name: string; onHand: string; minStock: string }[]
  lowStockCount: number
  pendingApprovals: number
  salesCount: number; salesCountPrev: number; salesCountChangePercent: string
  monthlyRevenue: { month: string; revenue: number }[]
  topProducts: { code: string; name: string; qtySold: number; revenue: number }[]
  slowProducts: { code: string; name: string; onHand: number; value: number; soldLast30Days: number }[]
  branchPerformance: { code: string; name: string; revenue: number }[]
  reorderSuggestions: { productCode: string; productName: string; warehouse: string; onHand: number; reorderPoint: number; suggestedQty: number }[]
}

const PRESETS = [
  { value: 'today', label: 'Hari ini' },
  { value: 'yesterday', label: 'Kemarin' },
  { value: 'this_week', label: '7 hari terakhir' },
  { value: 'this_month', label: 'Bulan ini' },
  { value: 'last_month', label: 'Bulan lalu' },
  { value: 'this_quarter', label: 'Kuartal ini' },
  { value: 'this_year', label: 'Tahun ini' },
]

export default function DashboardPage() {
  const [preset, setPreset] = useState('this_month')
  const { data: session } = useSessionSafe()
  const branches = session?.branches ?? []
  const [branchId, setBranchId] = useState('')

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['dashboard', preset, branchId],
    queryFn: () => api<Summary>(`/dashboard/summary${qs({ preset, branchId: branchId || undefined })}`),
  })

  const presetLabel = PRESETS.find((p) => p.value === preset)?.label ?? preset

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">Dashboard Eksekutif</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {data ? `${formatDate(data.period.from)} — ${formatDate(data.period.to)}` : 'Ringkasan performa bisnis dari data transaksi aktual'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
            Periode: {presetLabel}
          </span>
          {branches.length > 1 && (
            <Select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="w-44">
              <option value="">Semua cabang</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          )}
          <Select value={preset} onChange={(e) => setPreset(e.target.value)} className="w-40">
            {PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </Select>
        </div>
      </div>

      {isLoading && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)}
          </div>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <Skeleton className="h-72 rounded-xl xl:col-span-2" />
            <Skeleton className="h-72 rounded-xl" />
          </div>
        </div>
      )}
      {error && <ErrorState message={error.message} onRetry={refetch} />}
      {data && (
        <div className="space-y-6">
          {/* KPI row */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Total Revenue (penjualan)" value={formatRupiah(data.revenue)} trend={Number(data.revenueChangePercent)} sub="vs periode sebelumnya" />
            <StatCard
              label="Laba Bersih"
              value={<span className={Number(data.netProfit) < 0 ? 'text-rose-600 dark:text-rose-400' : undefined}>{formatRupiah(data.netProfit)}</span>}
              trend={Number(data.netProfitChangePercent)}
              sub={`Margin ${data.grossMarginPercent}%`}
            />
            <StatCard label="Saldo Kas & Bank" value={formatRupiah(data.cashBalance)} sub={`${data.cashAccounts.length} akun`} />
            <StatCard label="Nilai Persediaan" value={formatRupiah(data.inventoryValuation)} sub={`${data.lowStockCount} produk di bawah minimum`} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Piutang Belum Dibayar" value={formatRupiah(data.outstandingReceivables)} sub="Accounts Receivable" />
            <StatCard label="Utang Supplier" value={formatRupiah(data.outstandingPayables)} sub="Accounts Payable" />
            <StatCard label="Order Penjualan" value={formatNumber(data.salesCount)} trend={Number(data.salesCountChangePercent)} sub="vs periode sebelumnya" />
            {data.pendingApprovals > 0 ? (
              <Link href="/approvals" className="block rounded-xl transition-shadow hover:shadow-md" aria-label={`Review ${data.pendingApprovals} approval tertunda`}>
                <StatCard label="Approval Tertunda" value={formatNumber(data.pendingApprovals)} sub="perlu tindakan — klik untuk review" />
              </Link>
            ) : (
              <StatCard label="Approval Tertunda" value={formatNumber(data.pendingApprovals)} sub="tidak ada antrian" />
            )}
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Pendapatan Bulanan (tahun berjalan)" subtitle="Dari invoice penjualan terposting" />
              <div className="h-72 p-4">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.monthlyRevenue}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgb(148 163 184 / 0.2)" vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 12 }} stroke="rgb(100 116 139)" tickLine={false} axisLine={false} />
                    <YAxis tick={{ fontSize: 11 }} stroke="rgb(100 116 139)" tickLine={false} axisLine={false} tickFormatter={(v: number) => `${Math.round(v / 1_000_000)}jt`} />
                    <Tooltip formatter={(v) => formatRupiah(Number(v))} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
                    <Bar dataKey="revenue" fill="rgb(79 70 229)" radius={[4, 4, 0, 0]} maxBarSize={42} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card>
              <CardHeader title="Performa Cabang" subtitle="Revenue periode terpilih" />
              <div className="h-72 p-4">
                {data.branchPerformance.every((b) => b.revenue === 0) ? (
                  <EmptyState title="Belum ada penjualan pada periode ini" />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.branchPerformance} layout="vertical">
                      <XAxis type="number" hide />
                      <YAxis dataKey="name" type="category" tick={{ fontSize: 11 }} width={130} stroke="rgb(100 116 139)" tickLine={false} axisLine={false} />
                      <Tooltip formatter={(v) => formatRupiah(Number(v))} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
                      <Bar dataKey="revenue" fill="rgb(16 185 129)" radius={[0, 4, 4, 0]} maxBarSize={28} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Card>
          </div>

          {/* Tables */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Produk Terlaris" subtitle="Berdasarkan nilai pengiriman periode terpilih" />
              {data.topProducts.length === 0 ? (
                <EmptyState title="Belum ada penjualan tercatat pada periode ini" />
              ) : (
                <Table>
                  <THead><TR><TH>Produk</TH><TH className="text-right">Qty Terjual</TH><TH className="text-right">Revenue</TH></TR></THead>
                  <TBody>
                    {data.topProducts.map((p) => (
                      <TR key={p.code}>
                        <TD><span className="font-medium text-slate-900 dark:text-slate-100">{p.code}</span> — {p.name}</TD>
                        <TD className="text-right">{formatNumber(p.qtySold)}</TD>
                        <TD className="text-right font-medium">{formatRupiah(p.revenue)}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              )}
            </Card>
            <Card>
              <CardHeader title="Stok Menipis" subtitle="Di bawah stok minimum" action={data.lowStockCount > 0 ? <Badge status="PENDING">{data.lowStockCount}</Badge> : undefined} />
              {data.lowStock.length === 0 ? (
                <EmptyState title="Semua stok aman" description="Tidak ada produk di bawah stok minimum." />
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.lowStock.map((p) => (
                    <li key={p.code}>
                      <Link href="/inventory" className="group flex items-center justify-between gap-2 px-5 py-3 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-slate-800 group-hover:text-indigo-600 dark:text-slate-200 dark:group-hover:text-indigo-400">{p.name}</p>
                          <p className="text-xs text-slate-500">{p.code}</p>
                        </div>
                        <div className="flex items-center gap-1 text-xs">
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                          <span className="font-medium text-amber-600 dark:text-amber-400">{formatNumber(p.onHand)}</span>
                          <span className="text-slate-400">/ min {formatNumber(p.minStock)}</span>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {data.reorderSuggestions.length > 0 && (
                <div className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  Saran reorder tersedia untuk {data.reorderSuggestions.length} produk.
                </div>
              )}
            </Card>
          </div>

          <Card>
            <CardHeader title="Produk Lambat Bergerak (Dead Stock)" subtitle="Stok ada tetapi tidak ada penjualan 30 hari terakhir" />
            {data.slowProducts.length === 0 ? (
              <EmptyState title="Tidak ada dead stock terdeteksi" />
            ) : (
              <Table>
                <THead><TR><TH>Produk</TH><TH className="text-right">On Hand</TH><TH className="text-right">Nilai Stok</TH><TH className="text-right">Terjual 30 Hari</TH></TR></THead>
                <TBody>
                  {data.slowProducts.map((p) => (
                    <TR key={p.code}>
                      <TD><span className="font-medium text-slate-900 dark:text-slate-100">{p.code}</span> — {p.name}</TD>
                      <TD className="text-right">{formatNumber(p.onHand)}</TD>
                      <TD className="text-right">{formatRupiah(p.value)}</TD>
                      <TD className="text-right"><Badge status={p.soldLast30Days === 0 ? 'CANCELLED' : 'DRAFT'}>{p.soldLast30Days === 0 ? '0 (statis)' : formatNumber(p.soldLast30Days)}</Badge></TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {data.cashAccounts.map((a) => (
              <Card key={a.code} className="p-4">
                <p className="text-xs text-slate-500 dark:text-slate-400">{a.name}</p>
                <p className="mt-1 text-lg font-semibold text-slate-900 dark:text-white">{formatRupiah(a.balance)}</p>
                <p className="mt-0.5 text-[11px] uppercase text-slate-400">{a.subtype}</p>
              </Card>
            ))}
          </div>

          <div className="flex justify-end">
            <Link href="/sales/orders" className="inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400">
              Lihat order penjualan <ArrowUpRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      )}
    </div>
  )
}

function useSessionSafe() {
  return useQuery({
    queryKey: ['session'],
    queryFn: () => api<{ branches: { id: string; code: string; name: string }[] }>('/auth/me'),
    staleTime: 60_000,
  })
}
