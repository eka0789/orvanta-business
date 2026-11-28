'use client'

import * as React from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui'

export interface ConfirmOptions {
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  /** input teks wajib (mis. alasan penolakan) */
  requireText?: { label: string; placeholder?: string }
}

const ConfirmContext = React.createContext<((opts: ConfirmOptions) => Promise<string | null>) | null>(null)

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<
    | { kind: 'idle' }
    | { kind: 'open'; opts: ConfirmOptions; resolve: (v: string | null) => void; text: string }
  >({ kind: 'idle' })

  const confirm = React.useCallback((opts: ConfirmOptions) => {
    return new Promise<string | null>((resolve) => {
      setState({ kind: 'open', opts, resolve, text: '' })
    })
  }, [])

  const close = (value: string | null) => {
    setState((s) => {
      if (s.kind === 'open') s.resolve(value)
      return { kind: 'idle' }
    })
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {state.kind === 'open' && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start gap-3">
              <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${state.opts.danger ? 'bg-rose-100 dark:bg-rose-950' : 'bg-amber-100 dark:bg-amber-950'}`}>
                <AlertTriangle className={`h-4.5 w-4.5 ${state.opts.danger ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'}`} />
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">{state.opts.title}</h2>
                {state.opts.message && (
                  <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-400">{state.opts.message}</p>
                )}
              </div>
            </div>
            {state.opts.requireText && (
              <div className="mt-4">
                <label className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-400">{state.opts.requireText.label} *</label>
                <input
                  autoFocus
                  value={state.text}
                  onChange={(e) => setState((s) => s.kind === 'open' ? { ...s, text: e.target.value } : s)}
                  placeholder={state.opts.requireText.placeholder}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => close(null)}>{state.opts.cancelLabel ?? 'Batal'}</Button>
              <Button
                variant={state.opts.danger ? 'danger' : 'primary'}
                disabled={!!state.opts.requireText && state.text.trim().length < 3}
                onClick={() => close(state.opts.requireText ? state.text.trim() : 'ok')}
              >
                {state.opts.confirmLabel ?? 'Ya, lanjutkan'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  )
}

export function useConfirm() {
  const ctx = React.useContext(ConfirmContext)
  if (!ctx) throw new Error('useConfirm must be used within ConfirmProvider')
  return ctx
}
