import { NextResponse } from 'next/server'
import { prisma } from '@/server/db'

export const dynamic = 'force-dynamic'

/** Liveness & readiness probe: verifies DB connectivity and reports uptime + latency. */
export async function GET() {
  const started = Date.now()
  try {
    await prisma.$queryRaw`SELECT 1`
    return NextResponse.json(
      {
        ok: true,
        status: 'healthy',
        db: 'up',
        latencyMs: Date.now() - started,
        uptimeSec: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      },
      { status: 200 },
    )
  } catch {
    return NextResponse.json(
      {
        ok: false,
        status: 'unhealthy',
        db: 'down',
        latencyMs: Date.now() - started,
        timestamp: new Date().toISOString(),
      },
      { status: 503 },
    )
  }
}
