'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  LayoutDashboard, Package, Warehouse, ShoppingCart, Truck, Banknote, Undo2, Bot, Landmark, Building, UserCog, BookOpen, CreditCard,
  Users, FileText, Settings, LogOut, Menu, X, CheckSquare, Building2, TrendingUp, Bell, Target, FileSignature, Coins,
  Calendar, ClipboardCheck, Wallet, Receipt, Layers, SlidersHorizontal,
} from 'lucide-react'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useSession } from '@/lib/session'
import { useConfirm } from '@/components/confirm'

const NAV = [
  { section: 'Platform', items: [
    { href: '/platform', label: 'Platform Console', icon: Building2, perm: '__platform' },
  ]},
  { section: 'Overview', items: [
    { href: '/', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard.view' },
    { href: '/ai', label: 'AI Assistant', icon: Bot, perm: 'ai.use' },
    { href: '/ai/forecast', label: 'AI Forecast', icon: TrendingUp, perm: 'inventory.view' },
    { href: '/approvals', label: 'Approvals', icon: CheckSquare, perm: 'approvals.view' },
  ]},
  { section: 'Operations', items: [
    { href: '/sales/orders', label: 'Sales Orders', icon: ShoppingCart, perm: 'sales.view' },
    { href: '/sales/invoices', label: 'Sales Invoices', icon: FileText, perm: 'sales.view' },
    { href: '/sales/payments', label: 'Sales Payments', icon: Wallet, perm: 'sales.view' },
    { href: '/sales/returns', label: 'Sales Returns', icon: Undo2, perm: 'sales.view' },
    { href: '/purchases/requests', label: 'Purchase Requests', icon: FileText, perm: 'purchasing.view' },
    { href: '/purchases/orders', label: 'Purchase Orders', icon: Truck, perm: 'purchasing.view' },
    { href: '/purchases/invoices', label: 'Supplier Invoices', icon: Receipt, perm: 'purchasing.view' },
    { href: '/purchases/payments', label: 'Supplier Payments', icon: Wallet, perm: 'purchasing.view' },
    { href: '/purchases/returns', label: 'Purchase Returns', icon: Undo2, perm: 'purchasing.view' },
  ]},
  { section: 'CRM', items: [
    { href: '/leads', label: 'Leads & Pipeline', icon: Target, perm: 'crm.view' },
    { href: '/quotations', label: 'Quotations', icon: FileSignature, perm: 'sales.view' },
    { href: '/customers/clv', label: 'Customer LTV', icon: Coins, perm: 'sales.view' },
  ]},
  { section: 'Inventory', items: [
    { href: '/inventory', label: 'Stock Balances', icon: Warehouse, perm: 'inventory.view' },
    { href: '/inventory/movements', label: 'Stock Movements', icon: Package, perm: 'inventory.view' },
    { href: '/inventory/opname', label: 'Stock Opname', icon: ClipboardCheck, perm: 'inventory.view' },
    { href: '/inventory/actions', label: 'Adjustments & Transfers', icon: SlidersHorizontal, perm: 'inventory.operation' },
  ]},
  { section: 'HR', items: [
    { href: '/hr', label: 'Karyawan', icon: UserCog, perm: 'hr.view' },
    { href: '/hr/departments', label: 'Departemen', icon: Building2, perm: 'hr.view' },
    { href: '/hr/operations', label: 'Absensi & Lembur', icon: Calendar, perm: 'hr.view' },
    { href: '/hr/payroll', label: 'Payroll', icon: Banknote, perm: 'hr.view' },
  ]},
  { section: 'Finance', items: [
    { href: '/finance/reports', label: 'Financial Reports', icon: Banknote, perm: 'finance.view' },
    { href: '/finance/journals', label: 'Journal Entries', icon: TrendingUp, perm: 'finance.view' },
    { href: '/finance/periods', label: 'Fiscal Periods', icon: Calendar, perm: 'finance.view' },
    { href: '/expenses', label: 'Expenses', icon: Receipt, perm: 'finance.view' },
    { href: '/budgets', label: 'Budgets', icon: Wallet, perm: 'finance.view' },
    { href: '/bank-reconciliation', label: 'Bank Reconciliation', icon: Landmark, perm: 'finance.view' },
    { href: '/fixed-assets', label: 'Fixed Assets', icon: Building, perm: 'finance.view' },
  ]},
  { section: 'Master Data', items: [
    { href: '/products', label: 'Products', icon: Package, perm: 'products.view' },
    { href: '/customers', label: 'Customers', icon: Users, perm: 'sales.view' },
    { href: '/suppliers', label: 'Suppliers', icon: Truck, perm: 'purchasing.view' },
  ]},
  { section: 'Knowledge', items: [
    { href: '/documents', label: 'Knowledge Base', icon: BookOpen, perm: 'documents.view' },
  ]},
  { section: 'Administration', items: [
    { href: '/settings', label: 'Settings', icon: Settings, perm: 'users.manage' },
    { href: '/settings/packs', label: 'Industry Packs', icon: Layers, perm: 'settings.view' },
    { href: '/billing', label: 'Billing', icon: CreditCard, perm: 'billing.manage' },
  ]},
]

interface NotificationItem {
  id: string
  type: string
  title: string
  body?: string | null
  link?: string | null
  readAt?: string | null
  createdAt: string
}

/** Waktu relatif sederhana: "5 mnt lalu", "2 jam lalu", "3 hr lalu". */
function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime()
  const minutes = Math.floor(diffMs / 60_000)
  if (minutes < 1) return 'baru saja'
  if (minutes < 60) return `${minutes} mnt lalu`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} jam lalu`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} hr lalu`
  return `${Math.floor(days / 30)} bln lalu`
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const { data: session } = useSession()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const notifRef = useRef<HTMLDivElement>(null)
  const can = (perm: string) => (session?.permissions ?? []).includes(perm)

  const visibleHrefs = NAV.flatMap((group) =>
    group.items.filter((i) => (i.perm === '__platform' ? session?.isPlatformAdmin : can(i.perm))).map((i) => i.href),
  )
  const activeHref = visibleHrefs
    .filter((href) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(href + '/')))
    .sort((a, b) => b.length - a.length)[0]

  // ── Notifications inbox (topbar) ──
  const { data: notifData } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<{ items: NotificationItem[]; unreadCount: number }>('/notifications'),
    refetchInterval: 60_000,
    staleTime: 30_000,
    enabled: Boolean(session),
  })
  const notifications = notifData?.items ?? []
  const unreadCount = notifData?.unreadCount ?? 0

  const markAll = useMutation({
    mutationFn: () => api('/notifications', { method: 'PUT', body: JSON.stringify({ all: true }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  })

  // Tutup dropdown saat klik di luar panel
  useEffect(() => {
    if (!notifOpen) return
    function onMouseDown(e: MouseEvent) {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [notifOpen])

  async function onNotificationClick(n: NotificationItem) {
    if (!n.readAt) {
      try {
        await api('/notifications', { method: 'PUT', body: JSON.stringify({ id: n.id }) })
      } catch { /* tetap lanjut navigasi walau gagal menandai */ }
      queryClient.invalidateQueries({ queryKey: ['notifications'] })
    }
    if (n.link) {
      setNotifOpen(false)
      router.push(n.link)
    }
  }

  async function logout() {
    const ok = await confirm({
      title: 'Keluar dari Orvanta Business?',
      message: 'Sesi Anda akan diakhiri.',
      confirmLabel: 'Keluar',
      danger: true,
    })
    if (!ok) return
    try {
      await api('/auth/logout', { method: 'POST' })
    } finally {
      queryClient.clear()
      router.push('/login')
      router.refresh()
    }
  }

  const initials = (session?.user.name ?? '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()
  const tenants = session?.tenants ?? []

  async function onSwitchTenant(tenantId: string) {
    if (!tenantId || tenantId === session?.tenant?.id) return
    await api('/auth/switch-tenant', { method: 'POST', body: JSON.stringify({ tenantId }) })
    queryClient.clear()
    router.push('/')
    router.refresh()
  }

  return (
    <div className="flex min-h-screen">
      {/* sidebar */}
      <aside className={cn(
        'fixed inset-y-0 left-0 z-40 flex w-60 -translate-x-full flex-col border-r border-slate-200 bg-white transition-transform lg:static lg:translate-x-0 dark:border-slate-800 dark:bg-slate-900',
        sidebarOpen && 'translate-x-0',
      )}>
        <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-slate-200 px-5 dark:border-slate-800">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white">O</div>
          <div>
            <p className="text-sm font-semibold leading-tight text-slate-900 dark:text-white">Orvanta Business</p>
            <p className="text-[10px] leading-tight text-slate-500 dark:text-slate-400">{session?.tenant?.name ?? '...'}</p>
          </div>
        </div>
        <nav className="flex-1 overflow-y-auto px-3 py-4">
          {NAV.map((group) => {
            const visible = group.items.filter((i) => i.perm === '__platform' ? session?.isPlatformAdmin : can(i.perm))
            if (visible.length === 0) return null
            return (
              <div key={group.section} className="mb-5">
                <p className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">{group.section}</p>
                <ul className="space-y-0.5">
                  {visible.map((item) => {
                    const active = item.href === activeHref
                    const Icon = item.icon
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          onClick={() => setSidebarOpen(false)}
                          className={cn(
                            'relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors',
                            active
                              ? 'bg-indigo-50 font-medium text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300'
                              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100',
                          )}
                        >
                          {active && (
                            <span className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-indigo-600 dark:bg-indigo-400" aria-hidden />
                          )}
                          <Icon className="h-4 w-4 shrink-0" />
                          {item.label}
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )
          })}
        </nav>
        <div className="shrink-0 border-t border-slate-200 px-5 py-2.5 dark:border-slate-800">
          <p className="truncate text-[10px] text-slate-400 dark:text-slate-500">v1.0 • {session?.tenant?.name ?? 'Orvanta Business'}</p>
        </div>
      </aside>
      {sidebarOpen && <div className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden" onClick={() => setSidebarOpen(false)} />}

      {/* main */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur lg:px-6 dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex items-center gap-3">
            <button className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden dark:hover:bg-slate-800" onClick={() => setSidebarOpen(!sidebarOpen)} aria-label="Toggle menu">
              {sidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <div className="hidden items-center gap-2 text-sm text-slate-500 sm:flex dark:text-slate-400">
              <Building2 className="h-4 w-4" />
              <span className="font-medium text-slate-700 dark:text-slate-200">{session?.company?.legalName ?? session?.tenant?.name ?? 'Platform Console'}</span>
              {tenants.length > 1 && session?.tenant?.id && (
                <select
                  aria-label="Ganti Tenant"
                  value={session.tenant.id}
                  onChange={(e) => onSwitchTenant(e.target.value)}
                  className="ml-2 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {tenants.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {/* notifications bell */}
            <div className="relative" ref={notifRef}>
              <button
                onClick={() => setNotifOpen((o) => !o)}
                className="relative rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                aria-label="Notifikasi"
                title="Notifikasi"
              >
                <Bell className="h-5 w-5" />
                {unreadCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold leading-none text-white">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 top-full z-30 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">Notifikasi</p>
                    {unreadCount > 0 && (
                      <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                        {unreadCount} baru
                      </span>
                    )}
                  </div>
                  <div className="max-h-96 overflow-auto">
                    {notifications.length === 0 ? (
                      <p className="px-4 py-10 text-center text-xs text-slate-400 dark:text-slate-500">Tidak ada notifikasi</p>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          onClick={() => onNotificationClick(n)}
                          className={cn(
                            'flex w-full items-start gap-2.5 px-4 py-3 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60',
                            n.readAt ? 'text-slate-400 dark:text-slate-500' : 'bg-indigo-50 dark:bg-indigo-950/40',
                          )}
                        >
                          {!n.readAt && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-500" aria-hidden />}
                          <span className="min-w-0 flex-1">
                            <span className={cn('block truncate text-sm', n.readAt ? 'font-normal text-slate-600 dark:text-slate-300' : 'font-medium text-slate-900 dark:text-white')}>
                              {n.title}
                            </span>
                            {n.body && <span className="mt-0.5 block truncate text-xs text-slate-500 dark:text-slate-400">{n.body}</span>}
                            <span className="mt-1 block text-[10px] text-slate-400 dark:text-slate-500">{timeAgo(n.createdAt)}</span>
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                  <div className="flex items-center justify-end border-t border-slate-100 px-3 py-2 dark:border-slate-800">
                    <button
                      onClick={() => markAll.mutate()}
                      disabled={unreadCount === 0 || markAll.isPending}
                      className="rounded px-2 py-1 text-xs font-medium text-indigo-600 transition-colors hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-40 dark:text-indigo-400 dark:hover:bg-indigo-950/50"
                    >
                      Tandai semua terbaca
                    </button>
                  </div>
                </div>
              )}
            </div>
            <div className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-1">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                {initials}
              </div>
              <div className="hidden text-right md:block">
                <p className="text-xs font-medium leading-tight text-slate-800 dark:text-slate-200">{session?.user.name}</p>
                <p className="text-[10px] leading-tight text-slate-500 dark:text-slate-400">{session?.roleNames?.[0]}</p>
              </div>
              <button onClick={logout} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600 dark:hover:bg-slate-800" title="Keluar" aria-label="Keluar">
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </header>
        <main className="flex-1 p-4 lg:p-6">{children}</main>
      </div>
    </div>
  )
}
