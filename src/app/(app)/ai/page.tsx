'use client'

import { Fragment, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Bot, Plus, Send } from 'lucide-react'
import { api, qs } from '@/lib/api'
import { cn, formatDateTime } from '@/lib/utils'
import { useCan, useSession } from '@/lib/session'
import { Button, Card, ErrorState, LoadingState, PageHeader, Skeleton, Textarea } from '@/components/ui'
import { useToast } from '@/components/toast'

// ── Bentuk payload API AI chat ──
interface ConversationSummary { id: string; title: string; createdAt: string }
interface ApiMessage { id: string; role: 'USER' | 'ASSISTANT'; content: string; createdAt: string; metaJson?: string | null }
interface ChatMeta {
  configured: boolean
  conversations: ConversationSummary[]
  conversation?: unknown
  messages?: ApiMessage[]
}
interface ChatSendResult { conversationId: string; answer: string; tool: string | null; mode: 'llm' | 'local-analytics' }

/** Pesan yang dirender di UI (dari server atau hasil optimistic). */
interface UiMessage {
  id: string
  role: 'USER' | 'ASSISTANT'
  content: string
  createdAt: string
  tool?: string | null
  mode?: 'llm' | 'local-analytics'
}

const EXAMPLE_QUESTIONS = [
  'Berapa omzet 30 hari terakhir?',
  'Cabang mana performanya terbaik?',
  'Produk apa paling banyak terjual?',
  'Berapa nilai stok saat ini?',
  'Prediksi stok MI-GOR-85',
  'Berapa piutang dan utang supplier?',
] as const

/** Ambil nama tool dari metaJson pesan ASSISTANT (aman terhadap bentuk tak terduga). */
function toolFromMeta(metaJson: string | null | undefined): string | null {
  if (!metaJson) return null
  try {
    const parsed: unknown = JSON.parse(metaJson)
    if (parsed && typeof parsed === 'object' && 'tool' in parsed) {
      const tool = (parsed as { tool?: unknown }).tool
      return typeof tool === 'string' ? tool : null
    }
  } catch { /* metaJson bukan JSON valid — abaikan */ }
  return null
}

/** Render **bold** sederhana: split '**', segmen ganjil jadi <strong> (React otomatis escape). */
function BoldSegments({ content }: { content: string }) {
  const parts = content.split('**')
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1
          ? <strong key={i} className="font-semibold">{part}</strong>
          : <Fragment key={i}>{part}</Fragment>,
      )}
    </>
  )
}

/** Header tab dua fitur AI — navigasi antar route /ai dan /ai/forecast. */
function AiTabs({ active }: { active: 'chat' | 'forecast' }) {
  const tabs = [
    { key: 'chat', href: '/ai', label: 'AI Assistant' },
    { key: 'forecast', href: '/ai/forecast', label: 'Forecast Stok' },
  ] as const
  return (
    <div className="flex w-fit flex-wrap gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          className={cn(
            'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
            active === t.key
              ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
              : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200',
          )}
        >
          {t.label}
        </Link>
      ))}
    </div>
  )
}

function MessageBubble({ msg }: { msg: UiMessage }) {
  if (msg.role === 'USER') {
    return (
      <div className="flex flex-col items-end">
        <div className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-indigo-600 px-4 py-2.5 text-sm leading-relaxed text-white">
          {msg.content}
        </div>
        <span className="mt-1 text-[10px] text-slate-400 dark:text-slate-500">{formatDateTime(msg.createdAt)}</span>
      </div>
    )
  }
  const captions: string[] = []
  if (msg.mode) captions.push(msg.mode === 'llm' ? 'Mode LLM' : 'Mode analitik lokal')
  if (msg.tool) captions.push(`tool: ${msg.tool}`)
  return (
    <div className="flex flex-col items-start">
      <Card className="max-w-[85%] px-4 py-3">
        <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700 dark:text-slate-300">
          <BoldSegments content={msg.content} />
        </div>
        {captions.length > 0 && (
          <p className="mt-2 border-t border-slate-100 pt-2 text-[10px] text-slate-400 dark:border-slate-800 dark:text-slate-500">
            {captions.join(' · ')}
          </p>
        )}
        <span className="mt-1 block text-[10px] text-slate-400 dark:text-slate-500">{formatDateTime(msg.createdAt)}</span>
      </Card>
    </div>
  )
}

function TypingIndicator() {
  return (
    <div className="flex">
      <Card className="inline-flex items-center gap-2.5 px-4 py-3">
        <span className="flex gap-1">
          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-400 [animation-delay:0ms]" />
          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-400 [animation-delay:150ms]" />
          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-400 [animation-delay:300ms]" />
        </span>
        <span className="text-sm text-slate-500 dark:text-slate-400">menyiapkan analisis...</span>
      </Card>
    </div>
  )
}

function EmptyChat({ onPick }: { onPick: (q: string) => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 py-10 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300">
        <Bot className="h-6 w-6" />
      </div>
      <div>
        <p className="text-sm font-medium text-slate-800 dark:text-slate-200">Tanya apa saja tentang data bisnis Anda</p>
        <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          Jawaban dihitung dari data transaksi terposting via tool analitik read-only — bukan tebakan.
        </p>
      </div>
      <div className="flex max-w-lg flex-wrap justify-center gap-2">
        {EXAMPLE_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => onPick(q)}
            className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-600 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-indigo-700 dark:hover:bg-indigo-950 dark:hover:text-indigo-300"
          >
            {q}
          </button>
        ))}
      </div>
    </div>
  )
}

export default function AiChatPage() {
  const can = useCan()
  const { isLoading: sessionLoading } = useSession()
  const toast = useToast()

  const [input, setInput] = useState('')
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<UiMessage[]>([])
  const [loadingConversation, setLoadingConversation] = useState(false)
  const bottomRef = useRef<HTMLDivElement | null>(null)

  // Status provider + daftar percakapan (sidebar)
  const { data: meta, isLoading: metaLoading, refetch: refetchMeta } = useQuery({
    queryKey: ['ai-chat'],
    queryFn: () => api<ChatMeta>('/ai/chat'),
  })

  const send = useMutation({
    mutationFn: (payload: { message: string; conversationId?: string }) =>
      api<ChatSendResult>('/ai/chat', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: (res) => {
      setConversationId(res.conversationId)
      setMessages((prev) => [
        ...prev,
        { id: crypto.randomUUID(), role: 'ASSISTANT', content: res.answer, createdAt: new Date().toISOString(), tool: res.tool, mode: res.mode },
      ])
      void refetchMeta()
    },
    onError: (err) => {
      toast.error('Gagal mengirim pesan', err instanceof Error ? err.message : 'Coba beberapa saat lagi.')
    },
  })

  // Auto-scroll ke bawah saat pesan berubah / indicator mengetik muncul
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, loadingConversation, send.isPending])

  function submit() {
    const text = input.trim()
    if (text.length < 2 || send.isPending) return
    // optimistic: tampilkan pesan user langsung
    setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: 'USER', content: text, createdAt: new Date().toISOString() }])
    setInput('')
    send.mutate({ message: text, conversationId: conversationId ?? undefined })
  }

  async function openConversation(id: string) {
    if (loadingConversation) return
    setLoadingConversation(true)
    try {
      const res = await api<ChatMeta>(`/ai/chat${qs({ conversationId: id })}`)
      setConversationId(id)
      setMessages((res.messages ?? []).map((m) => ({ id: m.id, role: m.role, content: m.content, createdAt: m.createdAt, tool: toolFromMeta(m.metaJson) })))
    } catch (err) {
      toast.error('Gagal memuat percakapan', err instanceof Error ? err.message : undefined)
    } finally {
      setLoadingConversation(false)
    }
  }

  function newConversation() {
    setConversationId(null)
    setMessages([])
    setInput('')
  }

  if (sessionLoading) return <LoadingState label="Memuat sesi..." />
  if (!can('ai.use')) return <ErrorState message="Anda tidak memiliki akses AI" />

  const conversations = meta?.conversations ?? []

  return (
    <div>
      <PageHeader
        title="AI Assistant"
        description="Tanya jawab data bisnis — dijawab dari tool analitik read-only di atas data tenant Anda"
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <AiTabs active="chat" />
        <div className="ml-auto">
          {metaLoading ? (
            <Skeleton className="h-6 w-56" />
          ) : (
            <span
              className={cn(
                'inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-medium',
                meta?.configured
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                  : 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300',
              )}
            >
              {meta?.configured ? 'Provider LLM aktif' : 'Mode analitik lokal (data aktual, narasi deterministik)'}
            </span>
          )}
        </div>
      </div>

      <div className="flex items-start gap-4">
        {/* Kolom chat */}
        <Card className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="h-[calc(100vh-16rem)] overflow-y-auto p-4">
            {loadingConversation ? (
              <LoadingState label="Memuat percakapan..." />
            ) : messages.length === 0 && !send.isPending ? (
              <EmptyChat onPick={setInput} />
            ) : (
              <div className="space-y-4">
                {messages.map((m) => <MessageBubble key={m.id} msg={m} />)}
                {send.isPending && <TypingIndicator />}
                <div ref={bottomRef} />
              </div>
            )}
          </div>
          <div className="border-t border-slate-100 p-3 dark:border-slate-800">
            <div className="flex items-end gap-2">
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    submit()
                  }
                }}
                placeholder="Tanya tentang omzet, performa cabang, stok, piutang, utang..."
                maxLength={2000}
                rows={2}
                className="min-h-11 resize-none"
              />
              <Button onClick={submit} loading={send.isPending} disabled={input.trim().length < 2} className="shrink-0">
                <Send className="h-4 w-4" /> Kirim
              </Button>
            </div>
            <p className="mt-1.5 text-[10px] text-slate-400 dark:text-slate-500">
              Enter untuk kirim · Shift+Enter baris baru · maks 2000 karakter
            </p>
          </div>
        </Card>

        {/* Sidebar riwayat — sembunyi di mobile */}
        <Card className="hidden w-64 shrink-0 md:block">
          <div className="border-b border-slate-100 px-4 py-3 dark:border-slate-800">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Riwayat Percakapan</p>
          </div>
          <div className="p-2">
            <Button variant="outline" size="sm" className="w-full" onClick={newConversation}>
              <Plus className="h-3.5 w-3.5" /> Percakapan baru
            </Button>
          </div>
          <div className="max-h-80 overflow-y-auto px-2 pb-2">
            {conversations.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-slate-400 dark:text-slate-500">Belum ada percakapan</p>
            ) : (
              conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => openConversation(c.id)}
                  className={cn(
                    'mb-1 w-full rounded-lg px-2.5 py-2 text-left transition-colors',
                    c.id === conversationId
                      ? 'bg-indigo-50 dark:bg-indigo-950/60'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800',
                  )}
                >
                  <p className={cn(
                    'truncate text-xs font-medium',
                    c.id === conversationId ? 'text-indigo-700 dark:text-indigo-300' : 'text-slate-700 dark:text-slate-300',
                  )}>
                    {c.title || 'Tanpa judul'}
                  </p>
                  <p className="text-[10px] text-slate-400 dark:text-slate-500">{formatDateTime(c.createdAt)}</p>
                </button>
              ))
            )}
          </div>
          <p className="border-t border-slate-100 px-4 py-3 text-[10px] leading-relaxed text-slate-400 dark:border-slate-800 dark:text-slate-500">
            AI hanya membaca data — tidak pernah melakukan posting atau mutasi.
          </p>
        </Card>
      </div>
    </div>
  )
}
