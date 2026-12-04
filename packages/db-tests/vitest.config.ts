import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // PGlite boots a WASM Postgres per file; give it time on slower machines.
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
