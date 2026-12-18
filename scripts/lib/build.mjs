// Shared build helper for the CLI and sidecar binaries.
//
// Why this exists
// ---------------
// Ink declares `react-devtools-core` as an *optional* peer dependency and
// imports it only when `process.env.DEV === 'true'`. The package is not
// installed here, so `bun build --compile` cannot resolve it.
//
// The previous workaround was `--external react-devtools-core`. That made
// the build succeed but broke the shipped binary: a compiled Bun executable
// resolves every externalized module at startup, so `dist/helion.exe` aborted
// with "Cannot find package 'react-devtools-core'" before it could even print
// `--version`.
//
// The fix is to resolve the specifier to a local stub through a Bun build
// plugin, so the import is bundled and never reaches the runtime module
// registry.
//
// Why the build runs in a subprocess
// ---------------------------------
// Bun's compiled Windows binary is broken when the build runs with the
// repository root as the current working directory: every *absolute-path*
// filesystem mutation fails with `EPERM`. The shipped CLI then fails every
// command that touches the session store (`helion sessions list`,
// `helion run`, `helion chat`), and the Tauri sidecar cannot start at all —
// the Desktop app is dead on arrival on Windows.
//
// The trigger is the working directory, not the entrypoint: the same sources
// compiled from any other directory produce a working binary, and the two
// artifacts differ only in a few hundred bytes of PE header (the section
// table and `SizeOfImage`), which is why the difference is invisible in the
// sources and only shows up at runtime.
//
// `process.chdir()` inside the build process is not enough — Bun keeps some
// of its own state rooted at the original working directory. So the build
// runs as a subprocess whose working directory is a throwaway directory,
// while `root` stays pointed at the repository so module resolution is
// unchanged.
//
// This module requires the Bun runtime (the runner uses `Bun.build`).

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const STUB_PATH = join(REPO_ROOT, 'scripts', 'stubs', 'react-devtools-core.ts');
const RUNNER = join(REPO_ROOT, 'scripts', 'lib', 'build-runner.mjs');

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
  if (!existsSync(RUNNER)) {
    throw new Error(`build runner not found: ${RUNNER}`);
  }

  const payload = JSON.stringify({
    entry: opts.entry,
    target: opts.target,
    minify: opts.minify === true,
    sourcemap: opts.sourcemap === true,
    define: { 'process.env.HELION_PRODUCT_BUILD': '"1"' },
  });

  // The executable is written inside the scratch directory and copied to its
  // final home afterwards. Writing it straight to the final path makes the
  // result depend on *where* it is written: a binary compiled straight into
  // the repository tree comes out broken on Windows, while the same build
  // written outside the tree works.
  //
  // The staged name is fixed rather than derived from the destination: the
  // result of the build depends on the length of the path the executable is
  // written to, so a name that changes from run to run (a pid, a timestamp)
  // makes the outcome change with it.
  const neutralDir = mkdtempSync(join(tmpdir(), 'helion-build-'));
  const staged = join(neutralDir, 'helion-build.exe');
  try {
    const r = spawnSync(
      process.execPath,
      [RUNNER, JSON.stringify({ ...JSON.parse(payload), outfile: staged })],
      {
        cwd: neutralDir,
        encoding: 'utf8',
        timeout: 15 * 60_000,
      },
    );
    if (r.error) {
      throw new Error(`bun build failed: ${r.error.message}`);
    }
    if (r.status !== 0) {
      if (r.stdout) console.error(r.stdout);
      if (r.stderr) console.error(r.stderr);
      throw new Error('bun build failed');
    }
    if (!existsSync(staged)) {
      throw new Error(`binary missing after build: ${staged}`);
    }
    mkdirSync(dirname(opts.outfile), { recursive: true });
    copyFileSync(staged, opts.outfile);
  } finally {
    rmSync(neutralDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
  if (!existsSync(opts.outfile)) {
    throw new Error(`binary missing after build: ${opts.outfile}`);
  }
}
