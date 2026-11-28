/** Prepares a clean prisma/test.db for the vitest suite (cross-platform env handling). */
import { execSync } from 'child_process'
import { existsSync, rmSync } from 'fs'

const dbPath = 'prisma/test.db'
if (existsSync(dbPath)) rmSync(dbPath)
if (existsSync(dbPath + '-journal')) rmSync(dbPath + '-journal')

execSync('npx prisma db push --skip-generate --accept-data-loss', {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: 'file:./prisma/test.db' },
})
console.log('test db ready')
