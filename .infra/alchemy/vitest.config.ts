import { defineConfig } from 'vitest/config'

/** Own config so Vitest does not walk up to the repository's project list. */
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
  },
})
