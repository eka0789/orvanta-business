import net from 'net'

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  retryAfterSec: number
}

const buckets = new Map<string, { count: number; resetAt: number }>()
let lastCleanupAt = Date.now()

/** Synchronous in-memory sliding bucket with periodic pruning (used by sync callers & fallback). */
export function checkRateLimit(identifier: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now()
  if (buckets.size > 500 || now - lastCleanupAt > 60_000) {
    lastCleanupAt = now
    for (const [k, v] of buckets) {
      if (v.resetAt < now) buckets.delete(k)
    }
  }
  const b = buckets.get(identifier)
  if (!b || b.resetAt < now) {
    buckets.set(identifier, { count: 1, resetAt: now + windowMs })
    return { allowed: true, remaining: Math.max(0, limit - 1), retryAfterSec: Math.ceil(windowMs / 1000) }
  }
  b.count += 1
  const retryAfterSec = Math.max(1, Math.ceil((b.resetAt - now) / 1000))
  return {
    allowed: b.count <= limit,
    remaining: Math.max(0, limit - b.count),
    retryAfterSec,
  }
}

function encodeResp(args: string[]): string {
  return `*${args.length}\r\n` + args.map((a) => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join('')
}

async function redisIncrWithExpiry(redisUrl: string, key: string, windowSec: number): Promise<number | null> {
  let parsed: URL
  try {
    parsed = new URL(redisUrl)
  } catch {
    return null
  }
  const host = parsed.hostname || '127.0.0.1'
  const port = Number(parsed.port || 6379)
  const password = parsed.password ? decodeURIComponent(parsed.password) : ''

  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port })
    let resolved = false
    let buf = ''
    const finish = (val: number | null) => {
      if (resolved) return
      resolved = true
      sock.destroy()
      resolve(val)
    }
    sock.setTimeout(300)
    sock.on('timeout', () => finish(null))
    sock.on('error', () => finish(null))

    const cmds: string[] = []
    if (password) cmds.push(encodeResp(['AUTH', password]))
    cmds.push(encodeResp(['INCR', key]))
    cmds.push(encodeResp(['EXPIRE', key, String(windowSec), 'NX']))

    sock.on('connect', () => {
      sock.write(cmds.join(''))
    })
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      const lines = buf.split('\r\n')
      // Look for integer reply `:<count>` from INCR (skip +OK from AUTH if present)
      for (const line of lines) {
        if (line.startsWith(':')) {
          const n = Number.parseInt(line.slice(1), 10)
          if (!Number.isNaN(n)) {
            finish(n)
            return
          }
        }
      }
    })
  })
}

/**
 * Distributed rate limiter using Redis (`REDIS_URL`) when configured,
 * gracefully falling back to in-memory buckets if Redis is unset or unreachable.
 */
export async function checkRateLimitDistributed(
  identifier: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult> {
  const redisUrl = process.env.REDIS_URL?.trim()
  if (redisUrl) {
    const windowSec = Math.max(1, Math.ceil(windowMs / 1000))
    const count = await redisIncrWithExpiry(redisUrl, `rl:${identifier}`, windowSec)
    if (count !== null) {
      return {
        allowed: count <= limit,
        remaining: Math.max(0, limit - count),
        retryAfterSec: windowSec,
      }
    }
  }
  return checkRateLimit(identifier, limit, windowMs)
}
