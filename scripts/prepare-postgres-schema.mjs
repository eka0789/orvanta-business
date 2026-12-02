import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const schemaPath = path.join(process.cwd(), 'prisma', 'schema.prisma')
const current = readFileSync(schemaPath, 'utf8')
const next = current.replace('provider = "sqlite"', 'provider = "postgresql"')

if (!next.includes('provider = "postgresql"')) {
  throw new Error('Failed to switch prisma/schema.prisma datasource provider to postgresql')
}

if (next !== current) {
  writeFileSync(schemaPath, next, 'utf8')
  console.log('Switched prisma/schema.prisma datasource provider to postgresql')
} else {
  console.log('prisma/schema.prisma already targets postgresql')
}
