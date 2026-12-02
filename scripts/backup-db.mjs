import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'

const dbUrl = process.env.DATABASE_URL ?? 'file:./dev.db'
const backupDir = path.resolve(process.cwd(), process.env.BACKUP_DIR ?? 'backups')
const retentionDays = Math.max(1, Number.parseInt(process.env.BACKUP_RETENTION_DAYS ?? '14', 10) || 14)

mkdirSync(backupDir, { recursive: true })
const stamp = new Date().toISOString().replace(/[:.]/g, '-')

if (dbUrl.startsWith('file:')) {
  const relPath = dbUrl.replace(/^file:/, '')
  const candidate = path.isAbsolute(relPath) ? relPath : path.resolve(process.cwd(), 'prisma', relPath)
  const source = existsSync(candidate) ? candidate : path.resolve(process.cwd(), relPath)
  if (!existsSync(source)) {
    console.error(`SQLite database file not found at ${source}`)
    process.exit(1)
  }
  const dest = path.join(backupDir, `orvanta-${stamp}.db`)
  copyFileSync(source, dest)
  console.log(`SQLite backup written to ${dest}`)
} else if (dbUrl.startsWith('postgres://') || dbUrl.startsWith('postgresql://')) {
  const dest = path.join(backupDir, `orvanta-${stamp}.sql`)
  const res = spawnSync('pg_dump', ['--no-owner', '--no-acl', dbUrl, '-f', dest], { stdio: 'inherit' })
  if (res.status !== 0) {
    console.error(`pg_dump failed with exit code ${res.status ?? 1}`)
    process.exit(res.status ?? 1)
  }
  console.log(`PostgreSQL backup written to ${dest}`)
} else {
  console.error(`Unsupported DATABASE_URL protocol: ${dbUrl}`)
  process.exit(1)
}

const cutoffMs = Date.now() - retentionDays * 86400_000
for (const file of readdirSync(backupDir)) {
  if (!file.startsWith('orvanta-')) continue
  const full = path.join(backupDir, file)
  if (statSync(full).mtimeMs < cutoffMs) {
    unlinkSync(full)
    console.log(`Pruned old backup: ${file}`)
  }
}
