'use client'

import Link from 'next/link'
import { Suspense, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { api } from '@/lib/api'
import { Button, Card, Field, Input } from '@/components/ui'
import { useToast } from '@/components/toast'

function ResetPasswordInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const toast = useToast()
  const tokenFromUrl = searchParams.get('token') ?? ''

  const [email, setEmail] = useState('')
  const [token, setToken] = useState(tokenFromUrl)
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [requested, setRequested] = useState(false)
  const [devToken, setDevToken] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const isResetStep = Boolean(tokenFromUrl || token)

  async function onRequestReset(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      const res = await api<{ message: string; devToken?: string }>('/auth/password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      })
      setRequested(true)
      if (res.devToken) setDevToken(res.devToken)
      toast.success('Permintaan terkirim', res.message)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mengirim permintaan reset'
      setError(message)
      toast.error('Gagal', message)
    } finally {
      setLoading(false)
    }
  }

  async function onResetPassword(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (password.length < 8) {
      setError('Password minimal 8 karakter')
      return
    }
    if (password !== confirmPassword) {
      setError('Konfirmasi password tidak cocok')
      return
    }
    setLoading(true)
    try {
      await api<{ reset: boolean }>('/auth/password', {
        method: 'PUT',
        body: JSON.stringify({ token, password }),
      })
      setDone(true)
      toast.success('Password diperbarui', 'Silakan login dengan password baru Anda.')
      setTimeout(() => router.push('/login'), 1500)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mereset password'
      setError(message)
      toast.error('Reset gagal', message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-100 via-white to-indigo-50 px-4 dark:from-slate-950 dark:via-slate-950 dark:to-indigo-950/40">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 text-lg font-bold text-white shadow-lg shadow-indigo-600/20">O</div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">Reset Password</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Orvanta Business</p>
        </div>
        <Card className="p-6 shadow-lg">
          {done ? (
            <div className="space-y-4 text-center">
              <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                Password berhasil diperbarui. Mengalihkan ke halaman login...
              </p>
              <Link href="/login" className="inline-block text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                Kembali ke Login
              </Link>
            </div>
          ) : isResetStep ? (
            <form onSubmit={onResetPassword} className="space-y-4">
              <Field label="Token Reset">
                <Input type="text" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Token dari email" required />
              </Field>
              <Field label="Password Baru">
                <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Minimal 8 karakter" minLength={8} required autoComplete="new-password" />
              </Field>
              <Field label="Konfirmasi Password Baru">
                <Input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Ulangi password baru" minLength={8} required autoComplete="new-password" />
              </Field>
              {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
              <Button type="submit" className="w-full" loading={loading}>Simpan Password Baru</Button>
              <div className="text-center">
                <Link href="/login" className="text-xs text-slate-500 hover:text-indigo-600 dark:text-slate-400">Kembali ke Login</Link>
              </div>
            </form>
          ) : (
            <form onSubmit={onRequestReset} className="space-y-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Masukkan email akun Anda untuk menerima tautan reset password.
              </p>
              <Field label="Email">
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nama@perusahaan.co.id" required autoComplete="email" />
              </Field>
              {requested && (
                <div className="space-y-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                  <p>Jika email terdaftar, instruksi reset telah dikirim.</p>
                  {devToken && (
                    <button
                      type="button"
                      className="font-medium underline"
                      onClick={() => setToken(devToken)}
                    >
                      Gunakan token dev untuk lanjut reset
                    </button>
                  )}
                </div>
              )}
              {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
              <Button type="submit" className="w-full" loading={loading}>Kirim Instruksi Reset</Button>
              <div className="text-center">
                <Link href="/login" className="text-xs text-slate-500 hover:text-indigo-600 dark:text-slate-400">Kembali ke Login</Link>
              </div>
            </form>
          )}
        </Card>
      </div>
    </div>
  )
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center text-sm text-slate-500">Memuat...</div>}>
      <ResetPasswordInner />
    </Suspense>
  )
}
