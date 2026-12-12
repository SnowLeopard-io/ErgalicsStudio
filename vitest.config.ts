import { defineConfig } from 'vitest/config';
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

// Single version source: the root package.json. Mirrors the __APP_VERSION__
// define in apps/studio/vite.config.ts so code that consumes it (citation,
// result records) sees the real version under vitest too.
const APP_VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./apps/studio/src', import.meta.url)),
      '@ergalics/plugin-sdk/types': fileURLToPath(new URL('./packages/plugin-sdk/src/types/index.ts', import.meta.url)),
      '@ergalics/plugin-sdk/tools': fileURLToPath(new URL('./packages/plugin-sdk/src/tools/index.ts', import.meta.url)),
      '@ergalics/plugin-sdk/plot': fileURLToPath(new URL('./packages/plugin-sdk/src/plot/index.ts', import.meta.url)),
      '@ergalics/plugin-sdk/bridges': fileURLToPath(new URL('./packages/plugin-sdk/src/bridges/index.ts', import.meta.url)),
      '@ergalics/plugin-sdk': fileURLToPath(new URL('./packages/plugin-sdk/src/index.ts', import.meta.url)),
      '@ergalics/plugin-signing/crypto': fileURLToPath(new URL('./packages/plugin-signing/src/crypto-primitives.ts', import.meta.url)),
      '@ergalics/plugin-signing': fileURLToPath(new URL('./packages/plugin-signing/src/index.ts', import.meta.url)),
      '@ergalics/plugins/builtin': fileURLToPath(new URL('./packages/plugins/src/builtin/index.ts', import.meta.url)),
      '@ergalics/plugins/builtin-stats': fileURLToPath(new URL('./packages/plugins/src/builtin-stats.ts', import.meta.url)),
      '@ergalics/plugins/categories': fileURLToPath(new URL('./packages/plugins/src/categories.ts', import.meta.url)),
      '@ergalics/plugins/marketplace': fileURLToPath(new URL('./packages/plugins/src/marketplace.ts', import.meta.url)),
      '@ergalics/plugins/demo-packages': fileURLToPath(new URL('./packages/plugins/src/marketplace-demo-packages.ts', import.meta.url)),
      '@ergalics/plugins': fileURLToPath(new URL('./packages/plugins/src/index.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['./tests/vitest.setup.ts'],
    // Heavy numerical tests (PINN training) can exceed 30 s when CI workers
    // are contended; 60 s keeps the suite deterministic under load.
    testTimeout: 60000,
    hookTimeout: 60000,
    restoreMocks: true,
  },
});
