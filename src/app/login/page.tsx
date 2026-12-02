'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Button, Card, Field, Input } from '@/components/ui'
import { useToast } from '@/components/toast'

const IS_DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === 'true'

interface LoginResponse {
  mfaRequired?: boolean
  challenge?: string
  isPlatformAdmin?: boolean
  tenant?: { id: string; name: string; slug: string } | null
}

export default function LoginPage() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [email, setEmail] = useState(IS_DEMO_MODE ? 'owner@nusantara.co.id' : '')
  const [password, setPassword] = useState('')
  const [mfaChallenge, setMfaChallenge] = useState<string | null>(null)
  const [totpCode, setTotpCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      const res = await api<LoginResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      })
      if (res?.mfaRequired && res.challenge) {
        setMfaChallenge(res.challenge)
        setTotpCode('')
        return
      }
      queryClient.clear()
      router.push(res?.isPlatformAdmin && !res?.tenant ? '/platform' : '/')
      router.refresh()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Login gagal'
      setError(message)
      toast.error('Login gagal', message)
    } finally {
      setLoading(false)
    }
  }

  async function onVerifyMfa(e: React.FormEvent) {
    e.preventDefault()
    if (!mfaChallenge) return
    setError(null)
    setLoading(true)
    try {
      const res = await api<LoginResponse>('/auth/mfa/challenge', {
        method: 'POST',
        body: JSON.stringify({ challenge: mfaChallenge, code: totpCode.trim() }),
      })
      queryClient.clear()
      router.push(res?.isPlatformAdmin && !res?.tenant ? '/platform' : '/')
      router.refresh()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Verifikasi MFA gagal'
      setError(message)
      toast.error('Verifikasi MFA gagal', message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-100 via-white to-indigo-50 px-4 dark:from-slate-950 dark:via-slate-950 dark:to-indigo-950/40">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 text-lg font-bold text-white shadow-lg shadow-indigo-600/20">O</div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">Orvanta Business</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">One Platform. Complete Business Control. Intelligent Decisions.</p>
        </div>
        <Card className="p-6 shadow-lg">
          {mfaChallenge ? (
            <form onSubmit={onVerifyMfa} className="space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">Verifikasi Dua Faktor (MFA)</h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Masukkan kode 6 digit dari aplikasi authenticator Anda.</p>
              </div>
              <Field label="Kode TOTP (6 digit)">
                <Input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  pattern="\d{6}"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  required
                  autoFocus
                />
              </Field>
              {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="flex-1"
                  onClick={() => {
                    setMfaChallenge(null)
                    setError(null)
                  }}
                >
                  Kembali
                </Button>
                <Button type="submit" className="flex-1" loading={loading}>Verifikasi</Button>
              </div>
            </form>
          ) : (
            <form onSubmit={onSubmit} className="space-y-4">
              <Field label="Email">
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nama@perusahaan.co.id" required autoComplete="email" />
              </Field>
              <Field label="Password">
                <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required autoComplete="current-password" />
              </Field>
              <div className="flex items-center justify-between">
                <Link href="/register" className="text-xs font-medium text-slate-500 hover:text-indigo-600 hover:underline dark:text-slate-400 dark:hover:text-indigo-400">
                  Daftar perusahaan baru
                </Link>
                <Link href="/reset-password" className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                  Lupa password?
                </Link>
              </div>
              {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
              <Button type="submit" className="w-full" loading={loading}>Masuk</Button>
            </form>
          )}
          {IS_DEMO_MODE && !mfaChallenge && (
            <div className="mt-5 border-t border-slate-100 pt-4 dark:border-slate-800">
              <p className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">Akun demo (password: <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">password123</code>):</p>
              <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                {['owner@nusantara.co.id', 'finance@nusantara.co.id', 'sales@nusantara.co.id', 'purchasing@nusantara.co.id', 'gudang@nusantara.co.id', 'gm@nusantara.co.id'].map((u) => (
                  <button key={u} type="button" className="truncate rounded px-1.5 py-0.5 text-left hover:bg-slate-100 hover:text-indigo-600 dark:hover:bg-slate-800" onClick={() => { setEmail(u); setPassword('password123') }}>
                    {u.split('@')[0]}
                  </button>
                ))}
              </div>
            </div>
          )}
        </Card>
        {IS_DEMO_MODE && (
          <p className="mt-6 text-center text-xs text-slate-400 dark:text-slate-500">Mode demo aktif — Orvanta Business</p>
        )}
      </div>
    </div>
  )
}
