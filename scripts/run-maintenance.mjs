const appUrl = (process.env.APP_URL ?? 'http://localhost:3100').replace(/\/+$/, '')
const secret = process.env.CRON_SECRET?.trim()

if (!secret) {
  console.error('CRON_SECRET is required to run maintenance cron script.')
  process.exit(1)
}

const res = await fetch(`${appUrl}/api/v1/cron/maintenance`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${secret}`,
    'Content-Type': 'application/json',
  },
})

const json = await res.json().catch(() => ({}))
if (!res.ok) {
  console.error('Maintenance job failed:', res.status, JSON.stringify(json))
  process.exit(1)
}

console.log('Maintenance completed:', JSON.stringify(json.data ?? json))
