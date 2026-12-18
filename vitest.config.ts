import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@helion/native': fileURLToPath(new URL('packages/native/src/index.ts', import.meta.url)),
      '@helion/agent-core': fileURLToPath(
        new URL('packages/agent-core/src/index.ts', import.meta.url),
      ),
      '@helion/tools': fileURLToPath(new URL('packages/tools/src/index.ts', import.meta.url)),
      '@helion/provider-anthropic': fileURLToPath(
        new URL('packages/provider-anthropic/src/index.ts', import.meta.url),
      ),
      '@helion/provider-openai': fileURLToPath(
        new URL('packages/provider-openai/src/index.ts', import.meta.url),
      ),
      '@helion/provider-shared': fileURLToPath(
        new URL('packages/provider-shared/src/index.ts', import.meta.url),
      ),
      '@helion/cli': fileURLToPath(new URL('packages/cli/src/index.ts', import.meta.url)),
      '@helion/permissions': fileURLToPath(
        new URL('packages/permissions/src/index.ts', import.meta.url),
      ),
      '@helion/sessions': fileURLToPath(new URL('packages/sessions/src/index.ts', import.meta.url)),
      '@helion/daemon': fileURLToPath(new URL('packages/daemon/src/index.ts', import.meta.url)),
      '@helion/context': fileURLToPath(new URL('packages/context/src/index.ts', import.meta.url)),
      '@helion/mcp': fileURLToPath(new URL('packages/mcp/src/index.ts', import.meta.url)),
    },
  },
  test: {
    globals: false,
    environment: 'node',
    // The suite gets its own temporary directory, under `.test-temp/`, and
    // removes it when the run ends. See scripts/vitest-global-setup.mjs:
    // a polluted OS temporary directory eventually makes Vitest unable to
    // create its own working directory, and the whole suite then fails to
    // start.
    globalSetup: ['./scripts/vitest-global-setup.mjs'],
    // Only the `packages/*` workspaces run under the root (Node) environment.
    //
    // The Desktop app ships its own Vitest project with a `jsdom` environment
    // (`apps/desktop/vitest.config.ts`). Loading its specs here made every
    // Desktop test fail with "window is not defined" — see IMP-001 in
    // UPDATE.md. Run them with `bun run test:desktop`.
    include: [
      'packages/*/test/**/*.test.ts',
      'packages/*/src/**/*.test.ts',
      'packages/*/test/**/*.test.tsx',
      'packages/*/src/**/*.test.tsx',
      'packages/mcp-servers/*/test/**/*.test.ts',
      'packages/mcp-servers/*/src/**/*.test.ts',
      'evals/test/**/*.test.ts',
      'scripts/lib/**/*.test.ts',
    ],
    exclude: ['node_modules', 'dist', 'apps/*/src-tauri', 'apps/*/dist'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['packages/*/src/**/*.ts'],
      exclude: ['packages/*/src/**/*.test.ts', 'packages/*/test/**', 'packages/*/scripts/**'],
    },
    testTimeout: 10_000,
    minWorkers: 1,
    maxWorkers: 4,
  },
});

void here;
