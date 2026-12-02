'use client'

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <html lang="id">
      <body className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-slate-900">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <h2 className="text-base font-semibold">Gangguan Sistem Tak Terduga</h2>
          <p className="mt-2 text-xs text-slate-500">
            Aplikasi tidak dapat merender tata letak utama. Silakan muat ulang halaman.
          </p>
          {error.digest && (
            <p className="mt-2 font-mono text-[11px] text-slate-400">Kode: {error.digest}</p>
          )}
          <button
            type="button"
            onClick={() => reset()}
            className="mt-5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
          >
            Muat Ulang Aplikasi
          </button>
        </div>
      </body>
    </html>
  )
}
