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
