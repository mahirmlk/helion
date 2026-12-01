import path from 'node:path';
import type { JSONSchema, Tool } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
import { redactSecrets } from '@helion/security';
import { type Policy, evaluateBinary, evaluatePath, policyFromEnv } from '@helion/security/policy';
import {
  type SandboxPlan,
  type ShellResult,
  exec,
  pathDirectories,
  planSandbox,
} from '@helion/shell';
import { authorizeEffect } from '../grounding.js';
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
  /**
   * Explicit sandbox policy. When omitted, the policy is resolved per call
   * from the environment via `policyFromEnv()` so env changes (and tests)
   * take effect without rebuilding the tool.
   */
  policy?: Policy;
  /** Where the Windows sandbox helper lives. */
  sandboxHelperPath?: string;
};

const clampInt = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round(value)));

/**
 * The policy gate for shell commands: it rejects the command when the
 * policy denies the invoked binary or an absolute path literal in the
 * command. `ask`/allow decisions proceed to the permission flow and then
 * to the OS sandbox, which is the boundary that actually contains the
 * command — this gate is a second, cheaper check on the command's text.
 */
function checkSandboxPolicy(policy: Policy, command: string): string | null {
  const bin = firstBinary(command);
  if (bin && evaluateBinary(policy, bin) === 'deny') {
    return `Denied by policy: binary '${bin}' is not allowed`;
  }
  for (const token of absolutePathTokens(command)) {
    if (evaluatePath(policy, token, 'write') === 'deny') {
      return `Denied by policy: path '${token}' is not allowed`;
    }
  }
  return null;
}

/** First shell word, skipping `VAR=x` assignments and surrounding quotes. */
function firstBinary(command: string): string | null {
  const tokens = command.trim().split(/\s+/).filter(Boolean);
  for (const raw of tokens) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(raw)) continue;
    const base = raw
      .replace(/^['"]+|['"]+$/g, '')
      .split('/')
      .pop()!
      .split('\\')
      .pop()!
      .replace(/\.exe$/i, '');
    return base.length > 0 ? base : null;
  }
  return null;
}

/** Whitespace-separated tokens that look like absolute paths. */
function absolutePathTokens(command: string): string[] {
  const out: string[] = [];
  for (const raw of command.split(/\s+/)) {
    const token = raw.replace(/^['"]+|['"]+$/g, '').replace(/[;,()]+$/g, '');
    if (token.startsWith('/') || /^[A-Za-z]:[\\/]/.test(token)) {
      out.push(token);
    }
  }
  return out;
}

export function createBashTool(options: BashToolOptions = {}): Tool {
  const defaultTimeout = clampInt(options.defaultTimeoutMs ?? 30_000, 1_000, 600_000);
  const defaultMaxOutput = clampInt(options.defaultMaxOutputBytes ?? 1_000_000, 1_024, 10_000_000);
  return {
    name: 'bash',
    description:
      'Run a shell command. Returns stdout, stderr, and exit code. Output is truncated at 1MB.',
    parameters: BashToolParameters,
    tags: ['shell', 'destructive'],
    authorizeEffectAtExecution: true,
    execute: async (args, ctx) => {
      const { command, timeout_ms, max_output_bytes } = args as {
        command: string;
        timeout_ms?: number;
        max_output_bytes?: number;
      };
      // A policy that cannot be loaded must not degrade into "no
      // restrictions": the command is refused instead of running unchecked.
      let policy: Policy;
      try {
        policy = options.policy ?? policyFromEnv();
      } catch (err) {
        return errorResult(`Denied by policy: ${err instanceof Error ? err.message : String(err)}`);
      }
      const denial = checkSandboxPolicy(policy, command);
      if (denial) return errorResult(denial);
      // The OS sandbox is the second, independent boundary. It is planned
      // per call (so a policy change takes effect immediately), and a failure
      // to plan it fails closed — the command does not run unrestricted.
      let sandbox: SandboxPlan;
      try {
        sandbox = planSandbox({
          policy,
          root: path.resolve(ctx.cwd),
          command,
          // The command has to be able to find the programs it runs.
          toolPaths: pathDirectories(ctx.env as NodeJS.ProcessEnv),
          ...(ctx.env.HOME !== undefined ? { homeDir: ctx.env.HOME } : {}),
          ...(options.sandboxHelperPath !== undefined
            ? { helperPath: options.sandboxHelperPath }
            : {}),
        });
      } catch (err) {
        return errorResult(
          `Denied by sandbox: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      const authorized = await authorizeEffect(
        ctx,
        (action) => action.kind === 'shell' && action.command === command && action.cwd === ctx.cwd,
        args,
      );
      if (!authorized)
        return errorResult('authorization expired or was revoked before the command started');
      const result: ShellResult = await exec(command, {
        cwd: ctx.cwd,
        env: ctx.env,
        // Clamp defensively in case the schema is bypassed; `0`/negative values
        // are clamped up to the minimum instead of disabling the guard.
        timeoutMs: clampInt(timeout_ms ?? defaultTimeout, 1_000, 600_000),
        maxOutputBytes: clampInt(max_output_bytes ?? defaultMaxOutput, 1_024, 10_000_000),
        signal: ctx.abortSignal,
        sandbox,
      });
      const parts: string[] = [];
      if (result.stdout) parts.push(`[stdout]\n${result.stdout}`);
      if (result.stderr) parts.push(`[stderr]\n${result.stderr}`);
      parts.push(`[exit_code] ${result.exitCode}${result.timedOut ? ' (timed out)' : ''}`);
      parts.push(`[duration_ms] ${result.durationMs}`);
      // Say so when the command ran without OS-level containment. The
      // transcript is the place a reader looks for what actually happened.
      if (!sandbox.contained || sandbox.backend === 'windows-job-object') {
        parts.push(`[sandbox] ${sandbox.description}`);
      }
      const base = parts.join('\n');
      const diags = extractDiagnostics(base);
      const block = formatDiagnosticsBlock(diags);
      // Redact well-known credential shapes from the command output. The
      // output goes to the model, to the terminal, and into the session
      // transcript, so a credential printed by a command would otherwise be
      // persisted in all three.
      const redacted = redactSecrets(block ? `${base}${block}` : base);
      return textResult(redacted.text);
    },
  };
}
