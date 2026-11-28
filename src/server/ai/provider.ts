/**
 * AI provider abstraction (ADR-005): OpenAI-compatible chat completions.
 * Tanpa API key → isConfigured() false → aplikasi memakai local analytics mode
 * (jawaban tetap dari data nyata via tools, hanya narasi LLM yang tidak ada).
 * Secret TIDAK PERNAH dikirim ke frontend.
 */
export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface ChatResult { content: string; tokensIn: number; tokensOut: number }

const baseUrl = () => process.env.AI_BASE_URL ?? 'https://api.openai.com/v1'
const apiKey = () => process.env.AI_API_KEY ?? ''
const model = () => process.env.AI_MODEL ?? 'gpt-4o-mini'

export function isAIConfigured(): boolean {
  return apiKey().length > 10
}

export async function chatComplete(messages: ChatMessage[], opts?: { temperature?: number; maxTokens?: number }): Promise<ChatResult> {
  if (!isAIConfigured()) throw new Error('AI provider not configured')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 30_000)
  try {
    const res = await fetch(`${baseUrl()}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey()}` },
      body: JSON.stringify({
        model: model(),
        messages,
        temperature: opts?.temperature ?? 0.2,
        max_tokens: opts?.maxTokens ?? 700,
      }),
      signal: controller.signal,
    })
    if (!res.ok) throw new Error(`AI provider HTTP ${res.status}`)
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[]
      usage?: { prompt_tokens?: number; completion_tokens?: number }
    }
    return {
      content: json.choices?.[0]?.message?.content ?? '',
      tokensIn: json.usage?.prompt_tokens ?? 0,
      tokensOut: json.usage?.completion_tokens ?? 0,
    }
  } finally {
    clearTimeout(timeout)
  }
}

export const AI_SYSTEM_PROMPT = `Anda adalah AI Business Assistant di Orvanta Business, ERP untuk perusahaan Indonesia.
Aturan mutlak:
1. Jawab HANYA berdasarkan data tools yang diberikan — jangan mengarang angka.
2. Sebutkan periode data dan sumbernya.
3. Bedakan dengan jelas: data aktual vs estimasi/prediksi.
4. Format jawaban: Ringkasan → Angka pendukung → Temuan utama → Rekomendasi tindakan → Sumber data & periode.
5. Jika data tidak tersedia atau tidak mencakup pertanyaan, katakan jujur.
6. Nominal dalam Rupiah. Bahasa Indonesia.`
