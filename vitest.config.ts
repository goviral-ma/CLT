import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  resolve: { alias: Object.fromEntries(['spec','verification','core','database','events','git','analyzer','mcp','knowledge','host-bridge','agent-setup'].map(p => [`@clt/${p}`, fileURLToPath(new URL(`./packages/${p}/src/index.ts`, import.meta.url))])) },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 30000, hookTimeout: 30000, fileParallelism: false }
});
