import { defineConfig } from 'tsup';
export default defineConfig({entry: ['apps/cli/src/index.ts'], outDir: 'dist/cli', format: ['esm'], target: 'node22', bundle: true, splitting: false, sourcemap: true, noExternal: [/^@clt\//], external: ['typescript'], removeNodeProtocol: false, banner: {js: '#!/usr/bin/env node'}, clean: true});
