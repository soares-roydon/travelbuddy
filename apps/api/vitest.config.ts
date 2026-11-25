import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    root: '.',
    include: ['test/**/*.test.ts'],
    testTimeout: 15_000,
    setupFiles: ['test/helpers/env.ts'],
  },
});
