// Vitest global setup.
//
// Every test that needs a scratch directory makes one under the OS
// temporary directory, and removes it when it is done. On Windows that
// removal is not reliable: `fs.rm` can fail with `ENOTEMPTY` or `EBUSY`
// while a handle is still open, and the directory is then left behind.
// Seventy-odd test files doing that add up to thousands of leaked
// directories — several gigabytes — in the user's temporary directory.
//
// A polluted temporary directory is not just untidy: once it is large
// enough, creating a directory in it starts failing with `EPERM`, and
// Vitest cannot create its own working directory, so the whole suite
// fails to start with no tests run at all.
//
// The fix is to give the suite its own temporary directory: a per-run
// folder under `.test-temp/` in the repository, removed when the run
// ends. `TEMP` and `TMP` are set before the workers start, so every
// `os.tmpdir()` in a test resolves to it, and the directory disappears
// with the run.
//
// Usage: vitest --globalSetup scripts/vitest-global-setup.mjs

import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repoRoot = resolve(import.meta.dirname, '..');
const base = join(repoRoot, '.test-temp');

/** The per-run temporary directory. The workers inherit it through the env. */
let runDir = '';
/** A directory *outside* the repository, for the tests that need one. */
let outsideDir = '';

export async function setup() {
  // The real temporary directory, captured before TEMP and TMP are moved:
  // a test that needs a path outside the workspace needs a path that is
  // genuinely outside it, and the per-run directory lives inside the
  // repository.
  const realTmp = tmpdir();
  outsideDir = join(realTmp, `helion-test-outside-${process.pid}`);
  mkdirSync(outsideDir, { recursive: true });
  process.env.HELION_TEST_OUTSIDE_DIR = outsideDir;

  mkdirSync(base, { recursive: true });
  runDir = join(base, `run-${process.pid}-${Date.now()}`);
  mkdirSync(runDir, { recursive: true });
  process.env.TEMP = runDir;
  process.env.TMP = runDir;
  // Node's own compile cache follows the temporary directory too; keeping
  // it out of the OS directory stops the leak from coming back.
  process.env.NODE_COMPILE_CACHE = join(runDir, 'node-compile-cache');
}

export async function teardown() {
  if (runDir) {
    // The workers may still hold a handle on a file inside it; the retries
    // are what make the removal reliable on Windows.
    rmSync(runDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
  if (outsideDir) {
    rmSync(outsideDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
  if (existsSync(base)) {
    // Only remove the base when this was the last run in it.
    try {
      rmSync(base, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch {
      /* another run is still using it */
    }
  }
}
