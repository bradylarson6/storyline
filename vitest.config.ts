import { defineConfig } from 'vitest/config'
import path from 'node:path'

/**
 * Unit tests only: pure functions, no browser, no network, no Supabase.
 *
 * `src/lib/parseReadingOrder.ts` and the matcher's tie detection have cost
 * real debugging time, and both are deterministic by design, so they are
 * cheap to pin down here rather than in the UI.
 */
export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
