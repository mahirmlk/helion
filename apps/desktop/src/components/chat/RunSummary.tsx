import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import type { TurnOutcome } from '../../state/slices/queue-policy.js';
import { useAppStore } from '../../state/store.js';
import { Button } from '../../ui/index.js';
import { useNotifier } from '../overlays/toastBridge.js';

export type RunSummaryData = {
  files: number;
  outputTokens: number;
  tokenSource: 'provider' | 'estimated' | 'mixed' | null;
  elapsedMs: number;
  checks: 'passed' | 'none';
};

function elapsedLabel(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function tokenLabel(tokens: number): string {
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}k`;
  return String(tokens);
}

/**
 * Terminal summary driven by the typed turn outcome — never by
 * error/stop-flag inference. Only a completed turn renders here:
 * with passing checks it earns the "Checks passed" title and success
 * toast; completed without checks says so plainly and earns neither.
 * Aborts, plans, limits, and failures are RunHeader's job.
 */
export function RunSummary(): React.ReactElement | null {
  const running = useAppStore((s) => s.running);
  const turnOutcome = useAppStore((s) => s.turnOutcome);
  const navigate = useAppStore((s) => s.navigate);
  const notify = useNotifier();
  const announced = useRef<TurnOutcome | null>(null);
  const [summary, setSummary] = useState<RunSummaryData | null>(null);

  useEffect(() => {
    if (running) {
      announced.current = null;
      setSummary(null);
      return;
    }
    if (turnOutcome === null || turnOutcome === announced.current) return;
    announced.current = turnOutcome;
    if (turnOutcome.kind !== 'completed') return;
    if (turnOutcome.checks === 'failed' || turnOutcome.checks === 'blocked') return;
    const state = useAppStore.getState();
    const elapsedMs =
      state.runEndedAt !== null && state.runStartedAt !== null
        ? Math.max(0, state.runEndedAt - state.runStartedAt)
        : 0;
    setSummary({
      files: state.changeRecords.length,
      outputTokens: state.lastUsage?.outputTokens ?? 0,
      tokenSource: state.lastUsage?.tokenSource ?? null,
      elapsedMs,
      checks: turnOutcome.checks === 'passed' ? 'passed' : 'none',
    });
    if (turnOutcome.checks === 'passed') {
      notify('success', 'Run complete — checks passed');
    }
  }, [running, turnOutcome, notify]);

  if (running || summary === null) return null;

  const title = summary.checks === 'passed' ? 'Checks passed' : 'Finished · No checks ran';

  return (
    <div className="run-summary" role="status" aria-label="Run summary">
      <div className="run-summary-body">
        <span className="run-summary-title">{title}</span>
        <span className="run-summary-stats">
          {summary.files > 0 ? (
            <>
              {summary.files} {summary.files === 1 ? 'file' : 'files'} changed ·{' '}
            </>
          ) : null}
          {summary.outputTokens > 0
            ? `${summary.tokenSource ?? 'estimated'} ${tokenLabel(summary.outputTokens)} output tokens · `
            : ''}
          {elapsedLabel(summary.elapsedMs)} elapsed
        </span>
      </div>
      {summary.files > 0 ? (
        <Button variant="secondary" size="sm" onClick={() => navigate({ name: 'files' })}>
          Review changes
        </Button>
      ) : null}
    </div>
  );
}
