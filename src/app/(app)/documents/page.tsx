'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, qs, type Pagination as ApiPagination } from '@/lib/api'
import { formatDate, cn } from '@/lib/utils'
import { useSession } from '@/lib/session'
import { Button, Card, CardHeader, PageHeader, EmptyState, ErrorState, Field, Input, Textarea, Toolbar, Table, THead, TH, TBody, TR, TD, TableSkeleton, Pagination } from '@/components/ui'
import { useToast } from '@/components/toast'
import { useConfirm } from '@/components/confirm'
import { BookOpen, Download, HelpCircle, Plus, Search, Send, Sparkles, Trash2, Upload } from 'lucide-react'

interface DocRow {
  id: string
  title: string
  sourceType: string
  fileName: string | null
  mimeType: string | null
  sizeBytes: number
  storageKey?: string | null
  content: string
  createdAt: string
  _count: { chunks: number }
}

interface SearchResponse {
  results: { documentId: string; documentTitle: string; idx: number; snippet: string; score: number }[]
  mode: string
  answer: string | null
}

type TabKey = 'docs' | 'ask'

const TABS: { key: TabKey; label: string; icon: typeof BookOpen }[] = [
  { key: 'docs', label: 'Dokumen', icon: BookOpen },
  { key: 'ask', label: 'Tanya (beta)', icon: HelpCircle },
]

function sourceLabel(row: DocRow): string {
  return row.sourceType === 'UPLOAD' ? 'Upload' : 'Paste'
}

export default function DocumentsPage() {
  const qc = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const { data: session, isLoading: sessionLoading } = useSession()

  const [tab, setTab] = useState<TabKey>('docs')

  // ── Tab Dokumen ──
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [uploadMode, setUploadMode] = useState<'PASTE' | 'UPLOAD'>('PASTE')
  const [formTitle, setFormTitle] = useState('')
  const [formContent, setFormContent] = useState('')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)

  const canManage = !!session?.permissions.includes('documents.manage')
  const canView = !!session?.permissions.includes('documents.view')

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['documents', page],
    queryFn: () => api<{ items: DocRow[]; pagination: ApiPagination }>(`/documents${qs({ page, pageSize: 20 })}`),
    enabled: canView && tab === 'docs',
  })

  const create = useMutation({
    mutationFn: async () => {
      if (uploadMode === 'UPLOAD') {
        if (!selectedFile) throw new Error('Pilih file untuk diunggah')
        const fd = new FormData()
        fd.append('file', selectedFile)
        fd.append('title', formTitle.trim() || selectedFile.name)
        if (formContent.trim()) fd.append('content', formContent.trim())
        const res = await fetch('/api/v1/documents', {
          method: 'POST',
          credentials: 'same-origin',
          body: fd,
        })
        const json = (await res.json()) as { ok?: boolean; data?: { id: string; chunkCount: number }; error?: { message?: string } }
        if (!res.ok || !json.ok || !json.data) {
          throw new Error(json.error?.message ?? 'Upload dokumen gagal')
        }
        return json.data
      }
      return api<{ id: string; chunkCount: number }>('/documents', {
        method: 'POST',
        body: JSON.stringify({
          title: formTitle.trim(),
          content: formContent,
          sourceType: 'PASTE',
          sizeBytes: formContent.length,
        }),
      })
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['documents'] })
      setFormTitle('')
      setFormContent('')
      setSelectedFile(null)
      setShowForm(false)
      toast.success('Dokumen ditambahkan', `Diindeks menjadi ${res.chunkCount} chunk.`)
    },
    onError: (e) => toast.error('Gagal menambah dokumen', e.message),
  })

  const del = useMutation({
    mutationFn: (id: string) => api<{ deleted: boolean }>(`/documents${qs({ id })}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['documents'] })
      toast.success('Dokumen dihapus')
    },
    onError: (e) => toast.error('Gagal menghapus dokumen', e.message),
  })

  const handleDelete = async (row: DocRow) => {
    const res = await confirm({
      title: 'Hapus dokumen?',
      message: `"${row.title}" beserta seluruh chunk indeksnya akan dihapus permanen.`,
      danger: true,
      confirmLabel: 'Ya, hapus',
    })
    if (res === null) return
    del.mutate(row.id)
  }

  // ── Tab Tanya ──
  const [question, setQuestion] = useState('')
  const ask = useMutation({
    mutationFn: (q: string) => api<SearchResponse>('/documents/search', {
      method: 'POST',
      body: JSON.stringify({ query: q, topK: 5 }),
    }),
    onError: (e) => toast.error('Pencarian gagal', e.message),
  })

  const submitAsk = (e: React.FormEvent) => {
    e.preventDefault()
    const q = question.trim()
    if (q.length < 2) return
    ask.mutate(q)
  }

  const contentValid =
    uploadMode === 'UPLOAD'
      ? Boolean(selectedFile)
      : formTitle.trim().length >= 2 && formContent.trim().length >= 30

  if (sessionLoading) {
    return (
      <div>
        <PageHeader title="Knowledge Base" description="Dokumen internal untuk pencarian (RAG lokal)" />
        <Card><TableSkeleton rows={5} cols={6} /></Card>
      </div>
    )
  }
  if (!canView) {
    return (
      <div>
        <PageHeader title="Knowledge Base" description="Dokumen internal untuk pencarian (RAG lokal)" />
        <Card><EmptyState title="Akses ditolak" description="Halaman ini membutuhkan izin documents.view." /></Card>
      </div>
    )
  }

  const filteredItems = data?.items.filter((row) => row.title.toLowerCase().includes(search.trim().toLowerCase())) ?? []

  return (
    <div>
      <PageHeader
        title="Knowledge Base"
        description="Dokumen internal & pencarian jawaban (RAG lokal, TF-IDF)"
        action={(
          <div className="flex gap-1 rounded-lg border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
            {TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={cn(
                  'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                  tab === t.key
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
                )}
              >
                <t.icon className="h-4 w-4" /> {t.label}
              </button>
            ))}
          </div>
        )}
      />

      {tab === 'docs' && (
        <>
          {canManage && (
            <Card className="mb-6">
              <CardHeader
                title="Tambah Dokumen"
                subtitle="Tempel konten dokumen untuk diindeks ke knowledge base"
                action={(
                  <Button onClick={() => setShowForm(!showForm)} disabled={del.isPending}>
                    <Plus className="h-4 w-4" /> {showForm ? 'Tutup' : 'Dokumen Baru'}
                  </Button>
                )}
              />
              {showForm && (
                <form
                  className="grid grid-cols-1 gap-4 p-5"
                  onSubmit={(e) => { e.preventDefault(); if (contentValid) create.mutate() }}
                >
                  <div className="inline-flex w-fit gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => setUploadMode('PASTE')}
                      className={cn('rounded-md px-3 py-1 text-xs font-medium', uploadMode === 'PASTE' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100' : 'text-slate-500')}
                    >
                      Paste Teks
                    </button>
                    <button
                      type="button"
                      onClick={() => setUploadMode('UPLOAD')}
                      className={cn('inline-flex items-center gap-1 rounded-md px-3 py-1 text-xs font-medium', uploadMode === 'UPLOAD' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100' : 'text-slate-500')}
                    >
                      <Upload className="h-3 w-3" /> Upload File
                    </button>
                  </div>
                  <Field label={uploadMode === 'UPLOAD' ? 'Judul (opsional, default nama file)' : 'Judul *'}>
                    <Input
                      value={formTitle}
                      onChange={(e) => setFormTitle(e.target.value)}
                      placeholder="mis. SOP Pengajuan Pembelian"
                      required={uploadMode === 'PASTE'}
                      minLength={uploadMode === 'PASTE' ? 2 : undefined}
                      maxLength={200}
                    />
                  </Field>
                  {uploadMode === 'UPLOAD' && (
                    <Field label="Lampiran File * (maks. 5 MB)">
                      <Input
                        type="file"
                        accept=".txt,.md,.csv,.json,.pdf,.doc,.docx,.xlsx,.png,.jpg,.jpeg"
                        onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                      />
                    </Field>
                  )}
                  <Field label={uploadMode === 'UPLOAD' ? 'Ringkasan / teks tambahan untuk indeks RAG (opsional)' : `Konten * (${formContent.length} karakter, min. 30)`}>
                    <Textarea
                      value={formContent}
                      onChange={(e) => setFormContent(e.target.value)}
                      placeholder={uploadMode === 'UPLOAD' ? 'Opsional: catatan pencarian atau ringkasan dokumen...' : 'Tempel isi dokumen di sini...'}
                      rows={uploadMode === 'UPLOAD' ? 4 : 10}
                      required={uploadMode === 'PASTE'}
                      minLength={uploadMode === 'PASTE' ? 30 : undefined}
                    />
                  </Field>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Batal</Button>
                    <Button type="submit" loading={create.isPending} disabled={!contentValid}>
                      {uploadMode === 'UPLOAD' ? 'Unggah & Indeks' : 'Simpan & Indeks'}
                    </Button>
                  </div>
                </form>
              )}
            </Card>
          )}

          <Card>
            <Toolbar>
              <div className="relative min-w-52 flex-1">
                <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input placeholder="Cari judul dokumen..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-8" />
              </div>
            </Toolbar>

            {isLoading && (
              <Table>
                <THead>
                  <TR><TH>Judul</TH><TH>Sumber</TH><TH className="text-right">Ukuran Konten</TH><TH className="text-right">Chunks</TH><TH>Dibuat</TH><TH /></TR>
                </THead>
                <TableSkeleton rows={5} cols={6} />
              </Table>
            )}
            {error && <ErrorState message={error.message} onRetry={refetch} />}
            {data && (filteredItems.length === 0
              ? <EmptyState title="Belum ada dokumen" description="Tambahkan dokumen pertama untuk mulai membangun knowledge base." />
              : (
                <>
                  <Table>
                    <THead>
                      <TR>
                        <TH>Judul</TH><TH>Sumber</TH>
                        <TH className="text-right">Ukuran Konten</TH><TH className="text-right">Chunks</TH>
                        <TH>Dibuat</TH><TH />
                      </TR>
                    </THead>
                    <TBody>
                      {filteredItems.map((row) => (
                        <TR key={row.id}>
                          <TD className="max-w-[280px] font-medium text-slate-900 dark:text-slate-100"><span className="line-clamp-2" title={row.title}>{row.title}</span></TD>
                          <TD>
                            {sourceLabel(row)}
                            {row.fileName && <span className="ml-1.5 text-xs text-slate-400">{row.fileName}</span>}
                          </TD>
                          <TD className="whitespace-nowrap text-right tabular-nums">{row.content.length.toLocaleString('id-ID')} char</TD>
                          <TD className="whitespace-nowrap text-right tabular-nums">{row._count.chunks}</TD>
                          <TD className="whitespace-nowrap">{formatDate(row.createdAt)}</TD>
                          <TD className="whitespace-nowrap text-right">
                            <div className="inline-flex items-center gap-1">
                              {row.storageKey && (
                                <a
                                  href={`/api/v1/documents/${row.id}/download`}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-indigo-600 dark:hover:bg-slate-800"
                                  title="Unduh lampiran"
                                  aria-label={`Unduh ${row.title}`}
                                >
                                  <Download className="h-4 w-4" />
                                </a>
                              )}
                              {canManage && (
                                <Button variant="ghost" size="icon" onClick={() => handleDelete(row)} disabled={del.isPending} aria-label={`Hapus ${row.title}`}>
                                  <Trash2 className="h-4 w-4 text-rose-500" />
                                </Button>
                              )}
                            </div>
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                  <Pagination
                    page={data.pagination.page}
                    pageSize={data.pagination.pageSize}
                    total={data.pagination.total}
                    onPageChange={setPage}
                  />
                </>
              ))}
          </Card>
        </>
      )}

      {tab === 'ask' && (
        <div className="space-y-4">
          <Card>
            <form className="flex flex-col gap-3 p-5 sm:flex-row sm:items-end" onSubmit={submitAsk}>
              <Field label="Pertanyaan">
                <Input
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="mis. Apa prosedur pengajuan pembelian?"
                  minLength={2}
                  maxLength={500}
                />
              </Field>
              <Button type="submit" loading={ask.isPending} disabled={question.trim().length < 2} className="sm:mb-0.5">
                <Send className="h-4 w-4" /> Cari
              </Button>
            </form>
          </Card>

          {ask.data?.answer && (
            <Card className="border-indigo-200 dark:border-indigo-900">
              <CardHeader
                title={<span className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-indigo-500" /> Jawaban AI</span>}
                subtitle="Disusun dari konteks knowledge base — verifikasi ke dokumen sumber"
              />
              <div className="whitespace-pre-wrap px-5 pb-5 text-sm leading-relaxed text-slate-700 dark:text-slate-200">{ask.data.answer}</div>
            </Card>
          )}

          {ask.isPending && <Card><TableSkeleton rows={3} cols={1} /></Card>}

          {ask.data && !ask.isPending && (ask.data.results.length === 0
            ? <Card><EmptyState title="Tidak ditemukan" description="Tidak ada potongan dokumen yang relevan dengan pertanyaan Anda." /></Card>
            : ask.data.results.map((r, i) => (
              <Card key={`${r.documentId}-${r.idx}`}>
                <div className="p-5">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-medium text-slate-900 dark:text-slate-100">{r.documentTitle}</h3>
                    <span className="shrink-0 rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium tabular-nums text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                      Skor {r.score.toFixed(3)}
                    </span>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">{r.snippet}</p>
                  {i === 0 && ask.data?.answer === null && (
                    <p className="mt-3 text-xs text-slate-400">AI belum dikonfigurasi — hasil di bawah dari pencarian lokal ({ask.data.mode}).</p>
                  )}
                </div>
              </Card>
            )))}
        </div>
      )}
    </div>
  )
}
