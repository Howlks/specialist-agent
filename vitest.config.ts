import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Os testes esperam os textos em português; os do inglês trocam SPECIALIST_LANG por conta própria.
    setupFiles: ['test/idioma-pt.ts'],
  },
})
