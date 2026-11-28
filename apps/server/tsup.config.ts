import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  outDir: 'dist',
  // never wipe dist/: node-windows keeps the service wrapper in dist/daemon/
  clean: false,
  sourcemap: true,
  // bundle the TS-only workspace package; keep real npm deps external
  noExternal: ['@lanflix/shared'],
});
