import { defineConfig } from 'vitest/config'
import path from 'path'

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    include: ['tests/**/*.test.ts'],
    hookTimeout: 120_000,
    testTimeout: 60_000,
    sequence: { concurrent: false },
    // both suites share one SQLite file — run strictly one after another
    fileParallelism: false,
  },
  // node-only tests: bypass the project's Tailwind v4 PostCSS config
  css: { postcss: {} },
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
})
