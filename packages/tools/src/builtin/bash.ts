import type { JSONSchema, Tool } from '@helion/agent-core';
import { type ShellResult, exec } from '@helion/shell';

export const BashToolParameters: JSONSchema = {
  type: 'object',
  properties: {
    command: { type: 'string', description: 'The shell command to execute' },
    timeout_ms: { type: 'integer', minimum: 0, description: 'Override the default 30s timeout' },
    max_output_bytes: {
      type: 'integer',
      minimum: 0,
      description: 'Override the default 1MB output cap',
    },
  },
  required: ['command'],
  additionalProperties: false,
};

export type BashToolOptions = {
  defaultTimeoutMs?: number;
  defaultMaxOutputBytes?: number;
};

export function createBashTool(options: BashToolOptions = {}): Tool {
  const defaultTimeout = options.defaultTimeoutMs ?? 30_000;
  const defaultMaxOutput = options.defaultMaxOutputBytes ?? 1_000_000;
  return {
    name: 'bash',
    description:
      'Run a shell command. Returns stdout, stderr, and exit code. Output is truncated at 1MB.',
    parameters: BashToolParameters,
    tags: ['shell', 'destructive'],
    execute: async (args, ctx) => {
      const { command, timeout_ms, max_output_bytes } = args as {
        command: string;
        timeout_ms?: number;
        max_output_bytes?: number;
      };
      const result: ShellResult = await exec(command, {
        cwd: ctx.cwd,
        env: ctx.env,
        timeoutMs: timeout_ms ?? defaultTimeout,
        maxOutputBytes: max_output_bytes ?? defaultMaxOutput,
        signal: ctx.abortSignal,
      });
      const parts: string[] = [];
      if (result.stdout) parts.push(`[stdout]\n${result.stdout}`);
      if (result.stderr) parts.push(`[stderr]\n${result.stderr}`);
      parts.push(`[exit_code] ${result.exitCode}${result.timedOut ? ' (timed out)' : ''}`);
      parts.push(`[duration_ms] ${result.durationMs}`);
      return parts.join('\n');
    },
  };
}
