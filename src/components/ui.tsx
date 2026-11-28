'use client'

import * as React from 'react'
import { cn, STATUS_STYLES } from '@/lib/utils'
import { Loader2 } from 'lucide-react'

// ── Button ──
type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline'
type ButtonSize = 'sm' | 'md' | 'lg' | 'icon'

const buttonStyles: Record<ButtonVariant, string> = {
  primary: 'bg-indigo-600 text-white hover:bg-indigo-500 focus-visible:ring-indigo-500 shadow-sm',
  secondary: 'bg-slate-900 text-white hover:bg-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white focus-visible:ring-slate-500',
  ghost: 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
  danger: 'bg-rose-600 text-white hover:bg-rose-500 focus-visible:ring-rose-500',
  outline: 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800',
}
const sizeStyles: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs',
  md: 'h-9.5 px-4 text-sm',
  lg: 'h-11 px-6 text-sm',
  icon: 'h-9 w-9',
}

export function Button({ variant = 'primary', size = 'md', className, loading, children, disabled, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize; loading?: boolean }) {
  return (
    <button
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50',
        buttonStyles[variant], sizeStyles[size], className,
      )}
      disabled={disabled || loading}
      {...props}
    >
      {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {children}
    </button>
  )
}

// ── Inputs ──
const fieldBase = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 disabled:bg-slate-50 disabled:text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500'

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return <input ref={ref} className={cn(fieldBase, 'h-9.5', className)} {...props} />
  },
)

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, children, ...props }, ref) {
    return <select ref={ref} className={cn(fieldBase, 'h-9.5', className)} {...props}>{children}</select>
  },
)

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...props }, ref) {
    return <textarea ref={ref} className={cn(fieldBase, 'min-h-20', className)} {...props} />
  },
)

export function Label({ className, children, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn('mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-400', className)} {...props}>{children}</label>
}

export function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <Label>{label}</Label>
      {children}
      {error && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  )
}

// ── Card ──
export function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn('rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900', className)}>{children}</div>
}

export function CardHeader({ title, subtitle, action }: { title: React.ReactNode; subtitle?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
      <div>
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}

// ── Badge ──
export function Badge({ status, children }: { status?: string; children?: React.ReactNode }) {
  const label = (children ?? status) as string
  const style = (status && STATUS_STYLES[status]) ?? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
  return <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium', style)}>{label}</span>
}

// ── Table primitives ──
export function Table({ children, className, minW = 900 }: { children: React.ReactNode; className?: string; minW?: number }) {
  return (
    <div className="overflow-x-auto">
      <table className={cn('w-full text-left text-sm', className)} style={{ minWidth: minW }}>{children}</table>
    </div>
  )
}
export function THead({ children }: { children: React.ReactNode }) {
  // children wajib <TR>...</TR> (baris header) — THead tidak menambahkan <tr> sendiri
  // agar tidak pernah terjadi <tr> bersarang (HTML invalid yang merusak grid kolom).
  return <thead className="border-b border-slate-200 bg-slate-50/60 text-[11px] uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">{children}</thead>
}
export function TH({ className, children, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return <th className={cn('whitespace-nowrap px-4 py-2.5 font-semibold', className)} {...props}>{children}</th>
}
export function TBody({ children }: { children: React.ReactNode }) {
  return <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{children}</tbody>
}
export function TR({ className, children, ...props }: React.HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn('align-top hover:bg-slate-50 dark:hover:bg-slate-800/50', className)} {...props}>{children}</tr>
}
export function TD({ className, children, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn('px-4 py-3 align-top text-slate-700 dark:text-slate-300', className)} {...props}>{children}</td>
}

// ── States ──
export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('h-5 w-5 animate-spin text-indigo-500', className)} />
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-slate-200 dark:bg-slate-800', className)} />
}

/** Skeleton baris tabel — pakai di dalam <TBody> saat loading. */
export function TableSkeleton({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <TBody>
      {Array.from({ length: rows }).map((_, r) => (
        <TR key={r}>
          {Array.from({ length: cols }).map((__, c) => (
            <TD key={c}>
              <Skeleton className={cn('h-4', c === 0 ? 'w-24' : c === cols - 1 ? 'w-16' : 'w-32')} />
            </TD>
          ))}
        </TR>
      ))}
    </TBody>
  )
}

export function LoadingState({ label = 'Memuat data...' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-16 text-slate-500 dark:text-slate-400">
      <Spinner />
      <p className="text-sm">{label}</p>
    </div>
  )
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
      <p className="text-sm font-medium text-slate-700 dark:text-slate-300">{title}</p>
      {description && <p className="max-w-sm text-sm text-slate-500 dark:text-slate-400">{description}</p>}
      {action}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message?: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
      <p className="text-sm font-medium text-rose-600 dark:text-rose-400">Terjadi kesalahan</p>
      <p className="max-w-md text-sm text-slate-500 dark:text-slate-400">{message ?? 'Gagal memuat data.'}</p>
      {onRetry && <Button variant="outline" size="sm" onClick={onRetry}>Coba lagi</Button>}
    </div>
  )
}

// ── Page header ──
export function PageHeader({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">{title}</h1>
        {description && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{description}</p>}
      </div>
      {action && <div className="flex items-center gap-2">{action}</div>}
    </div>
  )
}

export function StatCard({ label, value, sub, trend }: { label: string; value: React.ReactNode; sub?: string; trend?: number }) {
  return (
    <Card className="p-5">
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">{value}</p>
      <div className="mt-1 flex items-center gap-2 text-xs">
        {trend !== undefined && (
          <span className={cn('font-medium', trend >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400')}>
            {trend >= 0 ? '▲' : '▼'} {Math.abs(trend)}%
          </span>
        )}
        {sub && <span className="text-slate-500 dark:text-slate-400">{sub}</span>}
      </div>
    </Card>
  )
}

// ── Toolbar filter seragam ──
export function Toolbar({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-4 dark:border-slate-800">{children}</div>
}

// ── Pagination seragam ──
export function Pagination({ page, pageSize, total, onPageChange }: { page: number; pageSize: number; total: number; onPageChange: (p: number) => void }) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  return (
    <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm dark:border-slate-800">
      <p className="text-slate-500 dark:text-slate-400">
        Menampilkan <span className="font-medium text-slate-700 dark:text-slate-300">{from}–{to}</span> dari{' '}
        <span className="font-medium text-slate-700 dark:text-slate-300">{total}</span>
      </p>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>← Sebelumnya</Button>
        <span className="text-slate-500 dark:text-slate-400">Hal. {page}/{totalPages}</span>
        <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)}>Berikutnya →</Button>
      </div>
    </div>
  )
}

// ── Label status Indonesia terpusat ──
export const STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft', CONFIRMED: 'Dikonfirmasi', PENDING_APPROVAL: 'Menunggu Persetujuan', PENDING: 'Menunggu',
  APPROVED: 'Disetujui', REJECTED: 'Ditolak', POSTED: 'Terposting', PARTIALLY_DELIVERED: 'Sebagian Dikirim',
  PARTIALLY_RECEIVED: 'Sebagian Diterima', PARTIALLY_PAID: 'Sebagian Dibayar', COMPLETED: 'Selesai',
  CANCELLED: 'Dibatalkan', REVERSED: 'Direversal', PAID: 'Lunas', ACTIVE: 'Aktif', INACTIVE: 'Nonaktif',
  CONVERTED: 'Dikonversi', IN_TRANSIT: 'Dalam Pengiriman',
}
export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status
}
