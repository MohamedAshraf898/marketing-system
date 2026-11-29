import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/test/**/*.test.ts'],
    // one PostgreSQL server for the run; every test file gets its own database on it
    globalSetup: ['src/test/globalSetup.ts'],
    setupFiles: ['src/test/setup.ts'],
    testTimeout: 20000,
    hookTimeout: 60000,
  },
});
