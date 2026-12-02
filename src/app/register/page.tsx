'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Button, Card, Field, Input, Select } from '@/components/ui'
import { useToast } from '@/components/toast'

interface RegisterResponse {
  user: { id: string; name: string; email: string }
  tenant: { id: string; name: string; slug: string; status: string }
}

export default function RegisterPage() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const toast = useToast()

  const [companyName, setCompanyName] = useState('')
  const [ownerName, setOwnerName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [valuationMethod, setValuationMethod] = useState<'WAC' | 'FIFO'>('WAC')
  const [city, setCity] = useState('')
  const [phone, setPhone] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: React.FormEvent) {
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
      await api<RegisterResponse>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          companyName,
          ownerName,
          email,
          password,
          valuationMethod,
          city: city.trim() || undefined,
          phone: phone.trim() || undefined,
        }),
      })
      queryClient.clear()
      toast.success('Workspace siap digunakan', 'Trial 14 hari + COA standar telah dibuat.')
      router.push('/')
      router.refresh()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Registrasi gagal'
      setError(msg)
      toast.error('Registrasi gagal', msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-100 via-white to-indigo-50 px-4 py-8 dark:from-slate-950 dark:via-slate-950 dark:to-indigo-950/40">
      <div className="w-full max-w-lg">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 text-lg font-bold text-white shadow-lg shadow-indigo-600/20">O</div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">Daftar Orvanta Business</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Buat workspace perusahaan dengan trial gratis 14 hari & COA standar Indonesia.</p>
        </div>

        <Card className="p-6 shadow-lg">
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Nama Perusahaan *">
                <Input value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="PT Maju Nusantara" required minLength={2} />
              </Field>
              <Field label="Nama Pemilik / Admin *">
                <Input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="Budi Santoso" required minLength={2} />
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Email Bisnis *">
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="owner@perusahaan.co.id" required autoComplete="email" />
              </Field>
              <Field label="Metode Valuasi Stok">
                <Select value={valuationMethod} onChange={(e) => setValuationMethod(e.target.value as 'WAC' | 'FIFO')}>
                  <option value="WAC">WAC (Rata-rata Tertimbang)</option>
                  <option value="FIFO">FIFO (Masuk Pertama Keluar Pertama)</option>
                </Select>
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Kota (opsional)">
                <Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Jakarta" />
              </Field>
              <Field label="Telepon (opsional)">
                <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="021-555-1234" />
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Password * (min. 8 karakter)">
                <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" />
              </Field>
              <Field label="Konfirmasi Password *">
                <Input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required minLength={8} autoComplete="new-password" />
              </Field>
            </div>

            {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}

            <Button type="submit" className="w-full" loading={loading}>
              Buat Workspace Perusahaan
            </Button>

            <p className="text-center text-xs text-slate-500 dark:text-slate-400">
              Sudah punya akun?{' '}
              <Link href="/login" className="font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                Masuk di sini
              </Link>
            </p>
          </form>
        </Card>
      </div>
    </div>
  )
}
