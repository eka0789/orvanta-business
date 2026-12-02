'use client'

import Link from 'next/link'
import { AlertTriangle, RotateCcw } from 'lucide-react'
import { Button, Card } from '@/components/ui'

export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
      <Card className="w-full max-w-md p-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-rose-100 text-rose-600 dark:bg-rose-950 dark:text-rose-400">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Terjadi kesalahan aplikasi</h2>
        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
          Halaman mengalami gangguan sementara. Data transaksi Anda tetap aman.
        </p>
        {error.digest && (
          <p className="mt-2 font-mono text-[11px] text-slate-400">Kode referensi: {error.digest}</p>
        )}
        <div className="mt-5 flex justify-center gap-2">
          <Button size="sm" onClick={() => reset()}>
            <RotateCcw className="h-3.5 w-3.5" /> Coba Lagi
          </Button>
          <Link
            href="/"
            className="inline-flex items-center rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Ke Dashboard
          </Link>
        </div>
      </Card>
    </div>
  )
}
