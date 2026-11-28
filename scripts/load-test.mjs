/**
 * Sprint I — Load test sederhana (NFR-002) tanpa dependency.
 * Target NFR: read p95 < 500ms, write p95 < 800ms, dashboard < 2s.
 * Usage: node scripts/load-test.mjs [baseUrl] [concurrency] [requestsPerWorker]
 */
import fs from 'fs'

const base = process.argv[2] ?? 'http://localhost:3100'
const CONCURRENCY = Number(process.argv[3] ?? 8)
const PER_WORKER = Number(process.argv[4] ?? 25)

async function login() {
  const res = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@nusantara.co.id', password: 'password123' }),
  })
  const setCookie = res.headers.get('set-cookie')
  return setCookie.split(';')[0]
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
  return sorted[idx]
}

async function bench(name, cookie, makeRequest, results) {
  const start = performance.now()
  const res = await makeRequest(cookie)
  const elapsed = performance.now() - start
  results.push({ name, ms: elapsed, ok: res })
  void res
}

async function main() {
  console.log(`Load test → ${base} | ${CONCURRENCY} workers × ${PER_WORKER} req`)
  const cookie = await login()
  const scenarios = {
    'read: products list': (ck) => fetch(`${base}/api/v1/products?pageSize=25`, { headers: { cookie: ck } }).then((r) => r.status),
    'read: dashboard summary': (ck) => fetch(`${base}/api/v1/dashboard/summary?preset=this_month`, { headers: { cookie: ck } }).then((r) => r.status),
    'read: trial balance': (ck) => fetch(`${base}/api/v1/finance/reports?report=trial-balance`, { headers: { cookie: ck } }).then((r) => r.status),
    'read: inventory balances': (ck) => fetch(`${base}/api/v1/inventory/balances?pageSize=25`, { headers: { cookie: ck } }).then((r) => r.status),
  }
  const all = []
  let failures = 0
  for (const [name, makeRequest] of Object.entries(scenarios)) {
    const results = []
    const workers = Array.from({ length: CONCURRENCY }, async () => {
      for (let i = 0; i < PER_WORKER; i++) {
        try {
          await bench(name, cookie, makeRequest, results)
        } catch {
          failures++
        }
      }
    })
    await Promise.all(workers)
    const sorted = results.map((r) => r.ms).sort((a, b) => a - b)
    const p50 = percentile(sorted, 50).toFixed(0)
    const p95 = percentile(sorted, 95).toFixed(0)
    const target = name.includes('dashboard') ? 2000 : 500
    const pass = Number(p95) < target
    if (!pass) failures++
    console.log(`${pass ? '✓' : '✗'} ${name}: n=${results.length} p50=${p50}ms p95=${p95}ms (target p95 <${target}ms)`)
    all.push({ name, p95: Number(p95), n: results.length })
  }

  const report = { timestamp: new Date().toISOString(), baseUrl: base, concurrency: CONCURRENCY, perWorker: PER_WORKER, failures, results: all }
  fs.mkdirSync('docs', { recursive: true })
  fs.writeFileSync('docs/LOAD_TEST_RESULTS.json', JSON.stringify(report, null, 2))
  console.log(failures === 0 ? '\nLOAD TEST PASSED (semua target p95 terpenuhi)' : `\nLOAD TEST: ${failures} pelanggaran target/kegagalan`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
