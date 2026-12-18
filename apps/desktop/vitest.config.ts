import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

export default defineConfig({
  // Pin the project root to this directory so the config can be used from the
  // repository root (`vitest run --config apps/desktop/vitest.config.ts`) as
  // well as from inside `apps/desktop`.
  root: here,
  resolve: {
    alias: {
      '@helion/agent-core/verification': path.resolve(
        repoRoot,
        'packages/agent-core/src/verification.ts',
      ),
      '@helion/agent-core': path.resolve(repoRoot, 'packages/agent-core/src/index.ts'),
      '@helion/ui': path.resolve(repoRoot, 'packages/ui/src/index.ts'),
      '@helion/agent-core/': path.resolve(repoRoot, 'packages/agent-core/src/'),
      '@helion/ui/': path.resolve(repoRoot, 'packages/ui/src/'),
      'monaco-editor': path.resolve(here, 'test/mocks/monaco-editor.ts'),
    },
  },
  test: {
    globals: false,
    environment: 'jsdom',
    // The suite gets its own temporary directory, under `.test-temp/`, and
    // removes it when the run ends. See scripts/vitest-global-setup.mjs.
    globalSetup: [path.resolve(repoRoot, 'scripts/vitest-global-setup.mjs')],
    include: ['test/**/*.test.{ts,tsx}', 'src/**/*.test.{ts,tsx}'],
    exclude: ['src-tauri', 'node_modules', 'dist'],
  },
});
