import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');
const entry = path.join(repoRoot, 'packages', 'cli', 'src', 'bin', 'helion.ts');

// `--version` answers without loading the command registry: the registry is
// imported dynamically, so the whole CLI graph is never evaluated for it.
describe('the CLI --version fast path', () => {
  it('prints the version and exits cleanly', () => {
    const r = spawnSync(
      process.execPath,
      ['--import', 'tsx', entry, '--version'],
      { encoding: 'utf8', timeout: 60_000 },
    );
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('does not truncate its output on a pipe', () => {
    // `process.stdout.write` to a pipe is asynchronous: exiting straight
    // after it can lose the output, so `helion --version | head` prints
    // nothing. The fast path must not exit the process for that reason.
    const r = spawnSync(
      process.execPath,
      ['--import', 'tsx', entry, '--version'],
      { encoding: 'utf8', timeout: 60_000 },
    );
    expect(r.stdout).not.toBe('');
    expect(r.stdout.endsWith('\n')).toBe(true);
  });

  it('still loads the command registry for anything else', () => {
    // `--help` is answered by the registry, so it must list the commands —
    // which proves the fast path did not swallow it.
    const r = spawnSync(
      process.execPath,
      ['--import', 'tsx', entry, '--help'],
      { encoding: 'utf8', timeout: 60_000 },
    );
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('chat');
    expect(r.stdout).toContain('sessions');
  });
});
