import type { SandboxPlan, ShellResult } from '@helion/shell';
import { describe, expect, it } from 'vitest';
import { bashResult } from '../src/builtin/bash-result.js';

const sandbox: SandboxPlan = {
  backend: 'linux-bubblewrap',
  command: 'bwrap',
  args: [],
  description: 'isolated workspace',
  contained: true,
};

describe('bashResult', () => {
  it('marks a timed-out command as an error with its machine-readable code', () => {
    const result: ShellResult = {
      stdout: 'partial output',
      stderr: '',
      exitCode: null,
      timedOut: true,
      durationMs: 1_000,
      signal: 'SIGTERM',
      truncated: false,
      truncatedBytes: 0,
    };

    const output = bashResult(result, sandbox);

    expect(output.type).toBe('error');
    if (output.type !== 'error') throw new Error('timeout must be returned as an error');
    expect(output.code).toBe('E_TOOL_TIMEOUT');
    expect(output.message).toContain('partial output');
    expect(output.message).toContain('(timed out)');
  });

  it('redacts command output before returning it to the agent', () => {
    const result: ShellResult = {
      stdout: 'sk-abcdefghijklmnopqrstuvwxyz123456',
      stderr: '',
      exitCode: 0,
      timedOut: false,
      durationMs: 1,
      signal: null,
      truncated: false,
      truncatedBytes: 0,
    };

    const output = bashResult(result, sandbox);

    expect(output.type).toBe('text');
    if (output.type !== 'text') throw new Error('successful command must be returned as text');
    expect(output.content).not.toContain('abcdefghijklmnopqrstuvwxyz123456');
    expect(output.content).toContain('[redacted:openai-style-api-key]');
  });

  it('surfaces omitted bytes when a single-stream flood left no marker in the text', () => {
    const result: ShellResult = {
      stdout: 'a'.repeat(1024),
      stderr: '',
      exitCode: 0,
      timedOut: false,
      durationMs: 5,
      signal: null,
      truncated: true,
      truncatedBytes: 3976,
    };

    const output = bashResult(result, sandbox);

    expect(output.type).toBe('text');
    if (output.type !== 'text') throw new Error('successful command must be returned as text');
    expect(output.content).toContain('... [truncated, 3976 bytes omitted] ...');
    expect(output.meta).toMatchObject({ backend: 'linux-bubblewrap', phase: 'exited' });
  });
});
