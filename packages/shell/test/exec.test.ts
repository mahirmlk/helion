import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exec } from '../src/exec.js';
import { buildShellInvocation, isWindows } from '../src/platform.js';
import { truncate, truncatePair } from '../src/truncate.js';

let tmpDir: string;
beforeEach(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-shell-'));
});
afterEach(async () => {
  await fsp.rm(tmpDir, { recursive: true, force: true });
});

describe('buildShellInvocation', () => {
  it('uses sh -c on Unix', () => {
    if (isWindows()) return;
    const inv = buildShellInvocation('echo hi');
    expect(inv.command).toBe('/bin/sh');
    expect(inv.args).toEqual(['-c', 'echo hi']);
  });

  it('uses cmd.exe /d /s /c on Windows', () => {
    if (!isWindows()) return;
    const inv = buildShellInvocation('echo hi');
    expect(inv.command.toLowerCase()).toContain('cmd');
    expect(inv.args[0]).toBe('/d');
  });
});

describe('exec — basic', () => {
  it('captures stdout and exit code', async () => {
    const cmd = isWindows() ? 'echo hello' : 'echo hello';
    const r = await exec(cmd, { cwd: tmpDir, allowUncontained: true });
    expect(r.stdout.trim()).toBe('hello');
    expect(r.exitCode).toBe(0);
    expect(r.timedOut).toBe(false);
  });

  it('captures stderr', async () => {
    const cmd = isWindows() ? '1>&2 echo oops & exit 1' : 'echo oops 1>&2; exit 1';
    const r = await exec(cmd, { cwd: tmpDir, allowUncontained: true });
    expect(r.stderr.trim()).toBe('oops');
    expect(r.exitCode).toBe(1);
  });

  it('reports non-zero exit codes', async () => {
    const cmd = isWindows() ? 'exit 5' : 'exit 5';
    const r = await exec(cmd, { cwd: tmpDir, allowUncontained: true });
    expect(r.exitCode).toBe(5);
  });

  it('respects cwd', async () => {
    const cmd = isWindows() ? 'cd' : 'pwd';
    const r = await exec(cmd, { cwd: tmpDir, allowUncontained: true });
    if (isWindows()) {
      const norm = r.stdout.trim().toLowerCase().replace(/\\/g, '/');
      const tmpNorm = tmpDir.toLowerCase().replace(/\\/g, '/');
      expect(norm).toBe(tmpNorm);
    } else {
      const real = await fsp.realpath(tmpDir);
      expect(r.stdout.trim()).toBe(real);
    }
  });

  it('passes environment variables', async () => {
    const cmd = isWindows() ? 'echo %MY_VAR%' : 'echo "$MY_VAR"';
    const r = await exec(cmd, { cwd: tmpDir, env: { MY_VAR: 'banana' }, allowUncontained: true });
    expect(r.stdout.trim()).toBe('banana');
  });

  it('strips secret env vars from the child, restoring with keepEnvVars', async () => {
    const fakeKey = 'sk-leak-test-123';
    const showVar = isWindows() ? 'echo %ANTHROPIC_API_KEY%' : 'echo "$ANTHROPIC_API_KEY"';
    const r = await exec(showVar, {
      cwd: tmpDir,
      env: { ANTHROPIC_API_KEY: fakeKey },
      allowUncontained: true,
    });
    expect(r.stdout).not.toContain(fakeKey);
    const kept = await exec(showVar, {
      cwd: tmpDir,
      env: { ANTHROPIC_API_KEY: fakeKey },
      keepEnvVars: ['ANTHROPIC_API_KEY'],
      allowUncontained: true,
    });
    expect(kept.stdout).toContain(fakeKey);
  });
});

describe('exec — timeout', () => {
  it('kills long-running processes', async () => {
    const cmd = isWindows() ? 'ping -n 30 127.0.0.1 > NUL' : 'sleep 30';
    const start = Date.now();
    const r = await exec(cmd, { cwd: tmpDir, timeoutMs: 200, allowUncontained: true });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(5_000);
    expect(r.timedOut).toBe(true);
  });
});

describe('exec — abort', () => {
  it('respects AbortSignal', async () => {
    const controller = new AbortController();
    const cmd = isWindows() ? 'ping -n 30 127.0.0.1 > NUL' : 'sleep 30';
    setTimeout(() => controller.abort(), 100);
    const r = await exec(cmd, { cwd: tmpDir, signal: controller.signal, allowUncontained: true });
    expect(r.exitCode).not.toBe(0);
  });

  it('leaves no process running after the abort (IMP-012)', async () => {
    // The command schedules a marker file two seconds out. If the process
    // tree is really torn down, the marker never appears; if the abort only
    // detached from the child, it would.
    const marker = path.join(tmpDir, 'survivor.txt');
    const script = `setTimeout(() => require('fs').writeFileSync(${JSON.stringify(
      marker,
    )}, 'alive'), 2000)`;
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 150);
    await exec(`node -e ${JSON.stringify(script)}`, {
      cwd: tmpDir,
      signal: controller.signal,
      allowUncontained: true,
    });

    // Wait past the marker's deadline.
    await new Promise((r) => setTimeout(r, 3_000));
    const exists = await fsp
      .access(marker)
      .then(() => true)
      .catch(() => false);
    expect(exists).toBe(false);
  }, 20_000);
});

describe('exec — lingering grandchild', () => {
  it('kills descendants after the shell exits normally', async () => {
    if (isWindows()) return;
    const marker = path.join(tmpDir, 'normal-exit-survivor.txt');
    const script = `setTimeout(() => require('fs').writeFileSync(${JSON.stringify(
      marker,
    )}, 'alive'), 800)`;
    await exec(`node -e ${JSON.stringify(script)} & exit 0`, {
      cwd: tmpDir,
      allowUncontained: true,
    });
    await new Promise((r) => setTimeout(r, 1_200));
    await expect(fsp.access(marker)).rejects.toThrow();
  }, 10_000);

  it('resolves even when a detached grandchild keeps stdout open', async () => {
    if (isWindows()) return;
    const start = Date.now();
    const r = await exec('sleep 30 & echo started', { cwd: tmpDir, allowUncontained: true });
    const elapsed = Date.now() - start;
    expect(r.stdout.trim()).toBe('started');
    expect(elapsed).toBeLessThan(10_000);
  }, 15_000);
});

describe('truncate', () => {
  it('returns text unchanged when under limit', () => {
    expect(truncate('hello', 100)).toBe('hello');
  });

  it('truncates with a marker when over limit', () => {
    const long = 'x'.repeat(2000);
    const out = truncate(long, 100);
    expect(out.length).toBeLessThan(long.length);
    expect(out).toContain('truncated');
    expect(out).toContain('omitted');
  });

  it('truncates pair to half each when total over limit', () => {
    const out = truncatePair('a'.repeat(200), 'b'.repeat(200), 100);
    expect(out.stdout).toContain('truncated');
    expect(out.stderr).toContain('truncated');
  });

  it('clamps a non-positive cap up to the default instead of disabling truncation', () => {
    const long = 'x'.repeat(1_200_000);
    const out = truncate(long, 0);
    expect(out.length).toBeLessThan(long.length);
    expect(out).toContain('truncated');
    expect(out).toContain('omitted');
  });
});
