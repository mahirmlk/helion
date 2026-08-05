import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@helion/agent-core': path.resolve(repoRoot, 'packages/agent-core/src/index.ts'),
      '@helion/ui': path.resolve(repoRoot, 'packages/ui/src/index.ts'),
      '@helion/agent-core/*': path.resolve(repoRoot, 'packages/agent-core/src/*'),
      '@helion/ui/*': path.resolve(repoRoot, 'packages/ui/src/*'),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: '127.0.0.1',
  },
  envPrefix: ['VITE_', 'TAURI_'],
  build: {
    target: 'es2022',
    minify: 'esbuild',
    sourcemap: true,
  },
});
