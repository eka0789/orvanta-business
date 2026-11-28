/**
 * Test setup — hermetic SQLite DB (prisma/test.db) prepared by scripts/prepare-test-db.mjs.
 * Must set DATABASE_URL before importing @/server/db.
 */
process.env.DATABASE_URL = 'file:./prisma/test.db'
process.env.AUTH_SECRET = 'test-secret-for-vitest-only'
