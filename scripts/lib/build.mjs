// Shared build helper for the CLI and sidecar binaries.
//
// Why this exists
// ---------------
// Ink declares `react-devtools-core` as an *optional* peer dependency and
// imports it only when `process.env.DEV === 'true'`. The package is not
// installed here, so `bun build --compile` cannot resolve it.
//
// The previous workaround was `--external react-devtools-core`. That made the
// build succeed but broke the shipped binary: a compiled Bun executable
// resolves every externalized module at startup, so `dist/helion.exe` aborted
// with "Cannot find package 'react-devtools-core'" before it could even print
// `--version`.
//
// The fix is to resolve the specifier to a local stub through a Bun build
// plugin, so the import is bundled and never reaches the runtime module
// registry.
//
// This module requires the Bun runtime (it uses `Bun.build`).

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const STUB_PATH = join(REPO_ROOT, 'scripts', 'stubs', 'react-devtools-core.ts');

/**
 * Build a standalone Bun executable.
 *
 * @param {object} opts
 * @param {string} opts.entry Absolute path to the entrypoint.
 * @param {string} opts.outfile Absolute path of the binary to write.
 * @param {string} opts.target Bun compile target (e.g. `bun-windows-x64`).
 * @param {boolean} [opts.minify]
 * @param {boolean} [opts.sourcemap]
 * @returns {Promise<void>}
 */
export async function buildBinary(opts) {
  if (typeof Bun === 'undefined') {
    throw new Error('buildBinary requires the Bun runtime (bun build --compile)');
  }
  if (!existsSync(STUB_PATH)) {
    throw new Error(`build stub not found: ${STUB_PATH}`);
  }
  const result = await Bun.build({
    entrypoints: [opts.entry],
    compile: {
      target: opts.target,
      outfile: opts.outfile,
    },
    minify: opts.minify === true,
    sourcemap: opts.sourcemap === true ? 'linked' : 'none',
    define: { 'process.env.HELION_PRODUCT_BUILD': '"1"' },
    plugins: [
      {
        name: 'helion-build-stubs',
        setup(build) {
          build.onResolve({ filter: /^react-devtools-core$/ }, () => ({
            path: STUB_PATH,
            namespace: 'file',
          }));
        },
      },
    ],
  });
  if (!result.success) {
    for (const log of result.logs) {
      console.error(String(log));
    }
    throw new Error('bun build failed');
  }
  if (!existsSync(opts.outfile)) {
    throw new Error(`binary missing after build: ${opts.outfile}`);
  }
}
