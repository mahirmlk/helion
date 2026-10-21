import { sandboxAvailable } from '@helion/shell';
import { describe, expect, it } from 'vitest';
import { HookRunner } from '../src/index.js';

/**
 * The hook commands run inside the OS sandbox.
 *
 * These tests are about the hook's behaviour — placeholders, exit codes,
 * timeouts — not about the sandbox, which has its own tests. Where the
 * platform's mechanism is available the sandboxed path is exercised; where
 * it is not, the hook is refused and the behaviour cannot be observed, so
 * the test is skipped rather than silently green.
 */
const sandboxOk = sandboxAvailable({ backend: 'auto' } as never).available;

describe('HookRunner', () => {
  it.skipIf(!sandboxOk)('runs a simple post-edit hook with placeholders', async () => {
    const runner = new HookRunner({ 'post-edit': 'echo $TOOL on $CWD' });
    const result = await runner.run({
      type: 'post-edit',
      tool: 'edit',
      args: { path: 'a.txt' },
      cwd: process.cwd(),
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toMatch(/edit on/);
  });

  it.skipIf(!sandboxOk)('returns zero exit when no hook is configured', async () => {
    const runner = new HookRunner({});
    const result = await runner.run({
      type: 'pre-tool-call',
      tool: 'read',
      args: {},
      cwd: process.cwd(),
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('');
  });

  it.skipIf(!sandboxOk)('reports non-zero exit when the hook command fails', async () => {
    const runner = new HookRunner({ 'pre-tool-call': 'exit 7' });
    const result = await runner.run({
      type: 'pre-tool-call',
      tool: 'x',
      args: {},
      cwd: process.cwd(),
    });
    expect(result.exitCode).not.toBe(0);
  });

  it.skipIf(!sandboxOk)(
    'treats args as inert data even when they contain shell metacharacters',
    async () => {
      const isWin = process.platform === 'win32';
      const runner = new HookRunner({
        'pre-tool-call': isWin ? 'echo %ARGS%' : 'printf %s "$ARGS"',
      });
      const result = await runner.run({
        type: 'pre-tool-call',
        tool: 'x',
        args: { payload: '$(echo OUTSIDE_MARKER >&2); rm -rf ~' },
        cwd: process.cwd(),
      });
      expect(result.exitCode).toBe(0);
      // The payload is echoed as inert data; the `$(...)` must NOT be executed.
      expect(result.stdout).toContain('rm -rf');
      expect(result.stderr).not.toContain('OUTSIDE_MARKER');
    },
  );

  it.skipIf(!sandboxOk)('terminates a long-running hook on timeout', async () => {
    const runner = new HookRunner(
      { 'pre-tool-call': process.platform === 'win32' ? 'ping -n 30 127.0.0.1' : 'sleep 30' },
      { timeoutMs: 200 },
    );
    const started = Date.now();
    const result = await runner.run({
      type: 'pre-tool-call',
      tool: 'x',
      args: {},
      cwd: process.cwd(),
    });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result.stderr).toContain('timed out');
  });

  it.skipIf(!sandboxOk)('caps hook output at maxOutputBytes', async () => {
    const runner = new HookRunner(
      {
        'post-tool-call':
          process.platform === 'win32' ? 'echo hello' : 'echo hello && seq 1 100000',
      },
      { maxOutputBytes: 64 },
    );
    const result = await runner.run({
      type: 'post-tool-call',
      tool: 'x',
      args: {},
      cwd: process.cwd(),
    });
    expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThanOrEqual(128);
  });
});
