/** Prepares a clean prisma/test.db for the vitest suite (cross-platform env handling). */
import { execSync } from 'child_process'
import { existsSync, rmSync } from 'fs'

const dbPath = 'prisma/test.db'
for (const suffix of ['', '-journal', '-wal', '-shm']) {
  if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix)
}

const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx'
execSync(`${npxCmd} prisma db push --skip-generate --accept-data-loss`, {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: 'file:./test.db' },
})
console.log('test db ready')
