import { type ToolResult, errorResult, textResult } from '@helion/agent-core';
import { redactSecrets } from '@helion/security';
import type { SandboxPlan, ShellResult } from '@helion/shell';
import { extractDiagnostics, formatDiagnosticsBlock } from './bash-diagnostics.js';

export function bashResult(result: ShellResult, sandbox: SandboxPlan): ToolResult {
  const parts: string[] = [];
  if (result.stdout) parts.push(`[stdout]\n${result.stdout}`);
  if (result.stderr) parts.push(`[stderr]\n${result.stderr}`);
  parts.push(`[exit_code] ${result.exitCode}${result.timedOut ? ' (timed out)' : ''}`);
  parts.push(`[duration_ms] ${result.durationMs}`);
  if (!sandbox.contained || sandbox.backend === 'windows-job-object') {
    parts.push(`[sandbox] ${sandbox.description}`);
  }
  // A single-stream flood is capped by the exec collector at exactly the
  // cap, so truncatePair embeds no marker in the captured text even
  // though bytes were omitted. Surface the omission explicitly instead
  // of silently presenting partial output as complete.
  if (
    result.truncated &&
    !result.stdout.includes('[truncated') &&
    !result.stderr.includes('[truncated')
  ) {
    parts.push(`... [truncated, ${result.truncatedBytes} bytes omitted] ...`);
  }
  const base = parts.join('\n');
  const diagnostics = formatDiagnosticsBlock(extractDiagnostics(base));
  const redacted = redactSecrets(diagnostics ? `${base}${diagnostics}` : base).text;
  const meta = {
    backend: sandbox.backend,
    phase: result.timedOut ? 'timeout' : 'exited',
  };
  return result.timedOut
    ? errorResult(redacted, 'E_TOOL_TIMEOUT', meta)
    : textResult(redacted, meta);
}
