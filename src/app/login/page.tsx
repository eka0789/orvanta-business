'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { api } from '@/lib/api'
import { Button, Card, Field, Input } from '@/components/ui'
import { useToast } from '@/components/toast'

export default function LoginPage() {
  const router = useRouter()
  const toast = useToast()
  const [email, setEmail] = useState('owner@nusantara.co.id')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      await api('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) })
      router.push('/')
      router.refresh()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Login gagal'
      setError(message)
      toast.error('Login gagal', message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-100 via-white to-indigo-50 px-4 dark:from-slate-950 dark:via-slate-950 dark:to-indigo-950/40">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 text-lg font-bold text-white shadow-lg shadow-indigo-600/20">B</div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">Orvanta Business</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">One Platform. Complete Business Control. Intelligent Decisions.</p>
        </div>
        <Card className="p-6 shadow-lg">
          <form onSubmit={onSubmit} className="space-y-4">
            <Field label="Email">
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nama@perusahaan.co.id" required autoComplete="email" />
            </Field>
            <Field label="Password">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required autoComplete="current-password" />
            </Field>
            {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
            <Button type="submit" className="w-full" loading={loading}>Masuk</Button>
          </form>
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
        </Card>
        <p className="mt-6 text-center text-xs text-slate-400 dark:text-slate-500">PT Nusantara Distribusi Indonesia — tenant demo</p>
      </div>
    </div>
  )
}
