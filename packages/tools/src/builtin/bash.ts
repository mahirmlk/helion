import type { JSONSchema, Tool } from '@helion/agent-core';
import { textResult } from '@helion/agent-core';
import { type ShellResult, exec } from '@helion/shell';
import { extractDiagnostics, formatDiagnosticsBlock } from './bash-diagnostics.js';

export const BashToolParameters: JSONSchema = {
  type: 'object',
  properties: {
    command: { type: 'string', description: 'The shell command to execute' },
    timeout_ms: {
      type: 'integer',
      minimum: 1_000,
      maximum: 600_000,
      description: 'Override the default 30s timeout (clamped to 1s–10min)',
    },
    max_output_bytes: {
      type: 'integer',
      minimum: 1_024,
      maximum: 10_000_000,
      description: 'Override the default 1MB output cap (clamped to 1KB–10MB)',
    },
  },
  required: ['command'],
  additionalProperties: false,
};

export type BashToolOptions = {
  defaultTimeoutMs?: number;
  defaultMaxOutputBytes?: number;
};

const clampInt = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round(value)));

export function createBashTool(options: BashToolOptions = {}): Tool {
  const defaultTimeout = clampInt(options.defaultTimeoutMs ?? 30_000, 1_000, 600_000);
  const defaultMaxOutput = clampInt(options.defaultMaxOutputBytes ?? 1_000_000, 1_024, 10_000_000);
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
        // Clamp defensively in case the schema is bypassed; `0`/negative values
        // are clamped up to the minimum instead of disabling the guard.
        timeoutMs: clampInt(timeout_ms ?? defaultTimeout, 1_000, 600_000),
        maxOutputBytes: clampInt(max_output_bytes ?? defaultMaxOutput, 1_024, 10_000_000),
        signal: ctx.abortSignal,
      });
      const parts: string[] = [];
      if (result.stdout) parts.push(`[stdout]\n${result.stdout}`);
      if (result.stderr) parts.push(`[stderr]\n${result.stderr}`);
      parts.push(`[exit_code] ${result.exitCode}${result.timedOut ? ' (timed out)' : ''}`);
      parts.push(`[duration_ms] ${result.durationMs}`);
      const base = parts.join('\n');
      const diags = extractDiagnostics(base);
      const block = formatDiagnosticsBlock(diags);
      return textResult(block ? `${base}${block}` : base);
    },
  };
}
