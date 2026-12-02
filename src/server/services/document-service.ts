import { Prisma } from '@prisma/client'
import { BusinessError } from '@/server/errors'
import { prisma } from '@/server/db'
import type { TenantContext } from '@/server/auth/session'

type Tx = Prisma.TransactionClient

/**
 * Knowledge Base / RAG lokal (ADR-005 local analytics mode).
 * Vektor = TF (term frequency) sederhana tanpa provider eksternal:
 * - lowercase + strip tanda baca + split whitespace
 * - buang stopword Indonesia ringkas
 * - embeddingJson disimpan compact sebagai [[term, tf], ...]
 */

/** Konten dokumen tidak memenuhi syarat minimum → HTTP 422 di route. */
export class ContentError extends BusinessError {
  constructor(message: string) {
    super('VALIDATION_ERROR', message)
  }
}

/** Stopword Indonesia ringkas — array kecil, cukup untuk TF lokal. */
const ID_STOPWORDS: readonly string[] = [
  'dan', 'yang', 'di', 'ke', 'dari', 'untuk', 'dengan', 'pada', 'adalah',
  'itu', 'ini', 'atau', 'jika', 'tidak', 'dalam', 'akan', 'telah', 'harus',
  'bisa', 'oleh', 'sebagai', 'juga', 'agar', 'dst',
]

const STOPWORDS = new Set<string>(ID_STOPWORDS)

/**
 * Pecah konten menjadi chunk ≤ maxLen karakter.
 * Split per paragraf → per kalimat, gabung greedy tanpa memotong kata;
 * kalimat yang lebih panjang dari maxLen dipotong di spasi terakhir.
 */
export function chunkText(content: string, maxLen = 400): string[] {
  const text = content.replace(/\r\n/g, '\n').trim()
  if (!text) return []

  const pieces: string[] = []
  for (const para of text.split(/\n{2,}/)) {
    for (const line of para.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      for (const sentence of trimmed.split(/(?<=[.!?])\s+/)) {
        const s = sentence.trim()
        if (s) pieces.push(s)
      }
    }
  }

  const chunks: string[] = []
  let current = ''
  for (const piece of pieces) {
    if (piece.length > maxLen) {
      if (current) {
        chunks.push(current)
        current = ''
      }
      let rest = piece
      while (rest.length > maxLen) {
        let cut = rest.lastIndexOf(' ', maxLen)
        if (cut < Math.floor(maxLen / 2)) cut = maxLen // tak ada spasi layak → potong keras
        chunks.push(rest.slice(0, cut).trim())
        rest = rest.slice(cut).trim()
      }
      current = rest
      continue
    }
    if (!current) {
      current = piece
    } else if (current.length + 1 + piece.length <= maxLen) {
      current += ' ' + piece
    } else {
      chunks.push(current)
      current = piece
    }
  }
  if (current) chunks.push(current)
  return chunks
}

/** TF lokal: lowercase, strip tanda baca, split whitespace, buang stopword. */
export function localVector(text: string): Map<string, number> {
  const tokens = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
  const vec = new Map<string, number>()
  for (const t of tokens) vec.set(t, (vec.get(t) ?? 0) + 1)
  return vec
}

/** Cosine similarity dua vektor TF sparse. */
export function cosine(a: Map<string, number>, b: Map<string, number>): number {
  if (a.size === 0 || b.size === 0) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (const va of a.values()) normA += va * va
  for (const [term, vb] of b) {
    const va = a.get(term)
    if (va !== undefined) dot += va * vb
    normB += vb * vb
  }
  if (normA === 0 || normB === 0) return 0
  return dot / Math.sqrt(normA * normB)
}

export interface IngestDocumentInput {
  title: string
  content: string
  sourceType: string // 'PASTE' | 'UPLOAD'
  fileName?: string | null
  mimeType?: string | null
  sizeBytes?: number
  storageKey?: string | null
}

/**
 * Buat KnowledgeDocument + chunk berindeks (embeddingJson = TF lokal).
 * Dipanggil di dalam prisma.$transaction.
 */
export async function ingestDocument(tx: Tx, ctx: TenantContext, input: IngestDocumentInput) {
  const content = input.content.trim()
  if (content.length < 30) {
    throw new ContentError('Konten dokumen minimal 30 karakter')
  }
  if (!input.title.trim()) {
    throw new ContentError('Judul dokumen wajib diisi')
  }

  const chunks = chunkText(content)
  const doc = await tx.knowledgeDocument.create({
    data: {
      tenantId: ctx.tenantId,
      title: input.title.trim(),
      sourceType: input.sourceType,
      fileName: input.fileName ?? null,
      mimeType: input.mimeType ?? null,
      sizeBytes: input.sizeBytes ?? content.length,
      storageKey: input.storageKey ?? null,
      content,
      uploadedBy: ctx.userId,
    },
  })

  if (chunks.length > 0) {
    await tx.knowledgeChunk.createMany({
      data: chunks.map((text, idx) => ({
        tenantId: ctx.tenantId,
        documentId: doc.id,
        idx,
        text,
        // compact: [[term, tf], ...]
        embeddingJson: JSON.stringify(Array.from(localVector(text).entries())),
      })),
    })
  }

  return { id: doc.id, title: doc.title, chunkCount: chunks.length }
}

export interface ChunkSearchResult {
  documentId: string
  documentTitle: string
  idx: number
  text: string
  score: number
}

/** Parse embeddingJson ([[term, tf], ...]) → Map; fallback ke TF dari teks. */
function parseEmbedding(json: string | null): Map<string, number> | null {
  if (!json) return null
  try {
    const parsed: unknown = JSON.parse(json)
    if (!Array.isArray(parsed)) return null
    const vec = new Map<string, number>()
    for (const pair of parsed) {
      if (
        Array.isArray(pair) && pair.length === 2 &&
        typeof pair[0] === 'string' && typeof pair[1] === 'number'
      ) {
        vec.set(pair[0], pair[1])
      }
    }
    return vec.size > 0 ? vec : null
  } catch {
    return null
  }
}

/**
 * Pencarian RAG lokal: vektor query di-skoring cosine terhadap
 * chunk tenant (500 terakhir), ambil topK dengan score > 0.02.
 */
export async function searchChunks(ctx: TenantContext, query: string, topK = 5): Promise<ChunkSearchResult[]> {
  const queryVec = localVector(query)
  if (queryVec.size === 0) return []

  const chunks = await prisma.knowledgeChunk.findMany({
    where: { tenantId: ctx.tenantId },
    orderBy: [{ document: { createdAt: 'desc' } }, { idx: 'asc' }],
    take: 500,
    include: { document: { select: { title: true } } },
  })

  const scored = chunks.map((chunk) => {
    const vec = parseEmbedding(chunk.embeddingJson) ?? localVector(chunk.text)
    return {
      documentId: chunk.documentId,
      documentTitle: chunk.document.title,
      idx: chunk.idx,
      text: chunk.text,
      score: cosine(queryVec, vec),
    }
  })

  return scored
    .filter((s) => s.score > 0.02)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
}
