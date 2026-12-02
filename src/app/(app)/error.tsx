'use client'

import Link from 'next/link'
import { AlertTriangle, RotateCcw } from 'lucide-react'
import { Button, Card } from '@/components/ui'

export default function AppShellError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4">
      <Card className="w-full max-w-md p-6 text-center">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-amber-100 text-amber-600 dark:bg-amber-950 dark:text-amber-400">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Gagal memuat modul ini</h2>
        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
          Terjadi kesalahan saat menampilkan halaman. Anda dapat mencoba memuat ulang modul ini.
        </p>
        {error.digest && (
          <p className="mt-2 font-mono text-[11px] text-slate-400">Kode referensi: {error.digest}</p>
        )}
        <div className="mt-5 flex justify-center gap-2">
          <Button size="sm" onClick={() => reset()}>
            <RotateCcw className="h-3.5 w-3.5" /> Muat Ulang
          </Button>
          <Link
            href="/"
            className="inline-flex items-center rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Dashboard
          </Link>
        </div>
      </Card>
    </div>
  )
}
