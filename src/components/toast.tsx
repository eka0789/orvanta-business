'use client'

import * as React from 'react'
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react'
import { cn } from '@/lib/utils'

type ToastKind = 'success' | 'error' | 'info'
interface ToastItem { id: number; kind: ToastKind; title: string; message?: string }

const ToastContext = React.createContext<{
  toast: (kind: ToastKind, title: string, message?: string) => void
} | null>(null)

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = React.useState<ToastItem[]>([])
  const seq = React.useRef(0)

  const toast = React.useCallback((kind: ToastKind, title: string, message?: string) => {
    const id = ++seq.current
    setItems((prev) => [...prev.slice(-4), { id, kind, title, message }])
    setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 4500)
  }, [])

  const icons: Record<ToastKind, React.ReactNode> = {
    success: <CheckCircle2 className="h-4.5 w-4.5 text-emerald-500" />,
    error: <AlertCircle className="h-4.5 w-4.5 text-rose-500" />,
    info: <Info className="h-4.5 w-4.5 text-indigo-500" />,
  }

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div className="pointer-events-none fixed right-4 top-4 z-[100] flex w-80 flex-col gap-2">
        {items.map((t) => (
          <div
            key={t.id}
            role="status"
            className={cn(
              'pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-white p-3.5 shadow-lg dark:bg-slate-900',
              t.kind === 'success' && 'border-emerald-200 dark:border-emerald-900',
              t.kind === 'error' && 'border-rose-200 dark:border-rose-900',
              t.kind === 'info' && 'border-indigo-200 dark:border-indigo-900',
            )}
          >
            <div className="mt-0.5">{icons[t.kind]}</div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{t.title}</p>
              {t.message && <p className="mt-0.5 line-clamp-3 text-xs text-slate-500 dark:text-slate-400">{t.message}</p>}
            </div>
            <button
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              onClick={() => setItems((prev) => prev.filter((x) => x.id !== t.id))}
              aria-label="Tutup notifikasi"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = React.useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used within ToastProvider')
  const { toast } = ctx
  return React.useMemo(() => ({
    success: (title: string, message?: string) => toast('success', title, message),
    error: (title: string, message?: string) => toast('error', title, message),
    info: (title: string, message?: string) => toast('info', title, message),
  }), [toast])
}
