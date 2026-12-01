import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // The tests expect the English texts; the Portuguese ones set SPECIALIST_LANG on their own.
    setupFiles: ['test/lang-en.ts'],
  },
})
