import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultPolicy } from '@helion/security';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exec } from '../src/exec.js';
import { buildShellInvocation, isWindows } from '../src/platform.js';
import { findWindowsSandboxHelper, planSandbox, sandboxAvailable } from '../src/sandbox.js';
import { truncate, truncatePair } from '../src/truncate.js';

let tmpDir: string;
beforeEach(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-shell-'));
});
afterEach(async () => {
  await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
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

  it('reports failure to create the sandbox process separately from a command exit', async () => {
    const result = await exec('unused', {
      cwd: tmpDir,
      sandbox: {
        backend: 'linux-bubblewrap',
        command: path.join(tmpDir, 'missing-sandbox-wrapper'),
        args: [],
        description: 'missing sandbox wrapper fixture',
        contained: true,
      },
    });

    expect(result.exitCode).toBeNull();
    expect(result.spawnError).toContain('missing-sandbox-wrapper');
  });

  it.skipIf(!isWindows())('preserves quoted arguments passed through cmd.exe', async () => {
    const r = await exec('node -e "console.log(1)"', {
      cwd: tmpDir,
      allowUncontained: true,
    });
    expect(r.stdout.trim()).toBe('1');
    expect(r.exitCode).toBe(0);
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
  it('caps oversized finite time and output limits and rejects non-finite limits', async () => {
    expect(() =>
      exec('echo unused', {
        cwd: tmpDir,
        timeoutMs: Number.POSITIVE_INFINITY,
        allowUncontained: true,
      }),
    ).toThrow('timeoutMs must be a finite number');
    expect(() =>
      exec('echo unused', {
        cwd: tmpDir,
        maxOutputBytes: Number.POSITIVE_INFINITY,
        allowUncontained: true,
      }),
    ).toThrow('maxOutputBytes must be a finite number');

    const scriptPath = path.join(tmpDir, 'large-output.cjs');
    await fsp.writeFile(
      scriptPath,
      "setTimeout(() => process.stdout.write('x'.repeat(10_000_001)), 50);\n",
    );
    const command = isWindows()
      ? `node "${scriptPath}"`
      : `'${process.execPath.replace(/'/g, "'\\''")}' '${scriptPath.replace(/'/g, "'\\''")}'`;
    const result = await exec(command, {
      cwd: tmpDir,
      timeoutMs: Number.MAX_SAFE_INTEGER,
      maxOutputBytes: Number.MAX_SAFE_INTEGER,
      allowUncontained: true,
    });

    expect(result.exitCode, JSON.stringify(result)).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.truncated).toBe(true);
    expect(Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr)).toBeLessThanOrEqual(
      10_000_000,
    );
  }, 15_000);

  it('kills long-running processes', async () => {
    const cmd = 'sleep 30';
    let sandbox: import('../src/sandbox.js').SandboxPlan | undefined;
    if (isWindows()) {
      sandbox = {
        backend: 'none',
        command: process.env.ComSpec ?? 'cmd.exe',
        args: ['/d', '/s', '/c', 'pause'],
        description: 'long-running cmd timeout fixture',
        contained: false,
      };
    }
    const start = Date.now();
    const r = await exec(cmd, {
      cwd: tmpDir,
      timeoutMs: 200,
      allowUncontained: sandbox === undefined,
      ...(sandbox ? { sandbox } : {}),
    });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(5_000);
    expect(r.timedOut, JSON.stringify(r)).toBe(true);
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

  it.skipIf(
    isWindows() &&
      (findWindowsSandboxHelper(undefined, 'win32') === null ||
        !sandboxAvailable({ ...defaultPolicy(), backend: 'windows-appcontainer' }, 'win32')
          .available),
  )(
    'leaves no process running after the abort (IMP-012)',
    async () => {
      // The command schedules a marker file two seconds out. If the process
      // tree is really torn down, the marker never appears; if the abort only
      // detached from the child, it would.
      const marker = path.join(tmpDir, 'survivor.txt');
      const script = `setTimeout(() => require('fs').writeFileSync(${JSON.stringify(
        marker,
      )}, 'alive'), 2000)`;
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 150);
      const command = `node -e ${JSON.stringify(script)}`;
      const sandbox = isWindows()
        ? planSandbox({
            policy: {
              ...defaultPolicy(),
              backend: 'windows-job-object',
              allowUnisolatedWindowsShell: true,
            },
            root: tmpDir,
            command,
          })
        : undefined;
      await exec(command, {
        cwd: tmpDir,
        signal: controller.signal,
        ...(sandbox ? { sandbox } : { allowUncontained: true }),
      });

      // Wait past the marker's deadline.
      await new Promise((r) => setTimeout(r, 3_000));
      const exists = await fsp
        .access(marker)
        .then(() => true)
        .catch(() => false);
      expect(exists).toBe(false);
    },
    20_000,
  );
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

  it('marks combined stdout and stderr truncation when their total exceeds the cap', async () => {
    const scriptPath = path.join(tmpDir, 'combined-output.cjs');
    await fsp.writeFile(
      scriptPath,
      "process.stdout.write('a'.repeat(600_000)); process.stderr.write('b'.repeat(600_000));\n",
    );
    const command = isWindows()
      ? `node "${scriptPath}"`
      : `'${process.execPath.replace(/'/g, "'\\''")}' '${scriptPath.replace(/'/g, "'\\''")}'`;
    const result = await exec(command, { cwd: tmpDir, allowUncontained: true });

    expect(result.exitCode).toBe(0);
    expect(result.truncated).toBe(true);
    expect(
      Buffer.byteLength(result.stdout, 'utf8') + Buffer.byteLength(result.stderr, 'utf8'),
    ).toBeLessThanOrEqual(1_000_000);
  }, 15_000);

  it('counts omitted bytes when a single stream floods past the cap', async () => {
    const scriptPath = path.join(tmpDir, 'single-flood.cjs');
    await fsp.writeFile(scriptPath, "process.stdout.write('a'.repeat(5000));\n");
    const command = isWindows()
      ? `node "${scriptPath}"`
      : `'${process.execPath.replace(/'/g, "'\\''")}' '${scriptPath.replace(/'/g, "'\\''")}'`;
    const result = await exec(command, {
      cwd: tmpDir,
      maxOutputBytes: 1024,
      allowUncontained: true,
    });

    expect(result.exitCode).toBe(0);
    expect(result.truncated).toBe(true);
    expect(result.truncatedBytes).toBeGreaterThan(0);
    expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(1024);
  }, 15_000);

  it('never splits a multibyte code point at the capture cap', async () => {
    const scriptPath = path.join(tmpDir, 'multibyte-flood.cjs');
    // 2-byte (é) and 4-byte (😀) sequences; a 1025-byte cap would land
    // mid-sequence for a naive byte slice.
    await fsp.writeFile(scriptPath, "process.stdout.write('é😀'.repeat(2000));\n");
    const command = isWindows()
      ? `node "${scriptPath}"`
      : `'${process.execPath.replace(/'/g, "'\\''")}' '${scriptPath.replace(/'/g, "'\\''")}'`;
    const result = await exec(command, {
      cwd: tmpDir,
      maxOutputBytes: 1025,
      allowUncontained: true,
    });

    expect(result.truncated).toBe(true);
    expect(result.stdout).not.toContain('\uFFFD');
  }, 15_000);

  it('does not mark output exactly at the cap as truncated', async () => {
    const scriptPath = path.join(tmpDir, 'exact-output.cjs');
    await fsp.writeFile(scriptPath, "process.stdout.write('x'.repeat(64));\n");
    const command = isWindows()
      ? `node "${scriptPath}"`
      : `'${process.execPath.replace(/'/g, "'\\''")}' '${scriptPath.replace(/'/g, "'\\''")}'`;
    const result = await exec(command, {
      cwd: tmpDir,
      maxOutputBytes: 64,
      allowUncontained: true,
    });

    expect(result.stdout).toBe('x'.repeat(64));
    expect(result.truncated).toBe(false);
  });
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

  it('preserves output under the combined cap even when one stream exceeds half', () => {
    const out = truncatePair('a'.repeat(60), '', 100);
    expect(out).toEqual({ stdout: 'a'.repeat(60), stderr: '' });
  });

  it('keeps multibyte text within the UTF-8 byte cap', () => {
    const out = truncate('é😀'.repeat(100), 100);
    expect(Buffer.byteLength(out, 'utf8')).toBeLessThanOrEqual(100);
    expect(out).toContain('truncated');
  });

  it('uses a compact marker when the cap is too small for the full marker', () => {
    const out = truncate('abcdefghij', 6);
    expect(Buffer.byteLength(out, 'utf8')).toBeLessThanOrEqual(6);
    expect(out).toBe('abc…');
  });

  it('keeps both streams within a byte cap including truncation markers', () => {
    const out = truncatePair('é'.repeat(100), '😀'.repeat(100), 100);
    expect(
      Buffer.byteLength(out.stdout, 'utf8') + Buffer.byteLength(out.stderr, 'utf8'),
    ).toBeLessThanOrEqual(100);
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
