/**
 * Screenshot generator README (headless, andal): login → 13 halaman → docs/screenshots/.
 * Usage: node scripts/capture-screenshots.mjs [baseUrl]
 */
import puppeteer from 'puppeteer-core'
import fs from 'fs'

const base = process.argv[2] ?? 'http://localhost:3100'
const CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
]
const executablePath = CHROME_PATHS.find((p) => fs.existsSync(p))
if (!executablePath) { console.error('Chrome/Edge tidak ditemukan'); process.exit(1) }

const dir = new URL('../docs/screenshots/', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')
fs.mkdirSync(dir, { recursive: true })

const browser = await puppeteer.launch({
  executablePath,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
})
const page = await browser.newPage()
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 })

// login: injeksi cookie sesi dari API (andal, tanpa interaksi form)
const loginRes = await fetch(`${base}/api/v1/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'owner@nusantara.co.id', password: process.env.DEMO_PASSWORD ?? 'password123' }),
})
const setCookie = loginRes.headers.get('set-cookie') ?? ''
const sessionValue = setCookie.split(';')[0].split('=')[1]
if (!loginRes.ok || !sessionValue) { console.error('login API gagal:', loginRes.status); process.exit(1) }
await page.setCookie({ name: 'businessos_session', value: sessionValue, domain: 'localhost', path: '/' })
await page.goto(`${base}/`, { waitUntil: 'networkidle2', timeout: 60000 })
await new Promise((r) => setTimeout(r, 2800))
console.log('logged in →', await page.url())

const shots = [
  ['01-login', `${base}/login`, 1500, true], // true = logout dulu di akhir sesi lainnya? tidak — login page hanya bila belum login; lewati
  ['02-dashboard', `${base}/`, 2800],
  ['03-sales-orders', `${base}/sales/orders`, 2600],
  ['04-sales-invoices', `${base}/sales/invoices`, 2600],
  ['05-inventory', `${base}/inventory`, 2600],
  ['06-finance-reports', `${base}/finance/reports`, 2600],
  ['07-bank-reconciliation', `${base}/bank-reconciliation`, 2600],
  ['08-fixed-assets', `${base}/fixed-assets`, 2600],
  ['09-hr-payroll', `${base}/hr/payroll`, 2600],
  ['10-ai-assistant', `${base}/ai`, 2600],
  ['11-forecast', `${base}/ai/forecast`, 3400],
  ['12-leads', `${base}/leads`, 2600],
  ['13-billing', `${base}/billing`, 2600],
]

for (const [name, url, settle] of shots) {
  if (name === '01-login') continue // halaman login hanya muncul saat belum login; diambil di akhir
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {})
  await new Promise((r) => setTimeout(r, settle))
  await page.screenshot({ path: `${dir}/${name}.png` })
  console.log('✓', name)
}

// halaman login: logout dulu supaya middleware tidak memantulkan
await page.evaluate(() => fetch('/api/v1/auth/logout', { method: 'POST' }))
await new Promise((r) => setTimeout(r, 800))
await page.goto(`${base}/login`, { waitUntil: 'networkidle2', timeout: 60000 })
await new Promise((r) => setTimeout(r, 1500))
await page.screenshot({ path: `${dir}/01-login.png` })
console.log('✓ 01-login')

await browser.close()
console.log('SELESAI —', fs.readdirSync(dir).length, 'file di docs/screenshots')
