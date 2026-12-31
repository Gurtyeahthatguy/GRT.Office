import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 20000,
    include: ['tests/**/*.test.js'],
    // Scratch probes in tests/tmp, and the fuzzers that scripts/fuzz.sh runs.
    exclude: ['tests/tmp/**', 'tests/fuzz/**', 'node_modules/**'],
    // ids.js uses the platform crypto, which Node exposes globally from 19
    // on.
    globals: false,
  },
});
