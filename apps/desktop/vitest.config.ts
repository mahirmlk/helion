import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

export default defineConfig({
  resolve: {
    alias: {
      '@helion/agent-core': path.resolve(repoRoot, 'packages/agent-core/src/index.ts'),
      '@helion/ui': path.resolve(repoRoot, 'packages/ui/src/index.ts'),
      '@helion/agent-core/': path.resolve(repoRoot, 'packages/agent-core/src/'),
      '@helion/ui/': path.resolve(repoRoot, 'packages/ui/src/'),
    },
  },
  test: {
    globals: false,
    environment: 'jsdom',
    include: ['test/**/*.test.{ts,tsx}', 'src/**/*.test.{ts,tsx}'],
    exclude: ['src-tauri', 'node_modules', 'dist'],
  },
});
