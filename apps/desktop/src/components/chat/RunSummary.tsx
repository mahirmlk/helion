import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Button } from '../../ui/index.js';
import { useNotifier } from '../overlays/toastBridge.js';

export type RunSummaryData = {
  files: number;
  outputTokens: number;
  tokenSource: 'provider' | 'estimated' | 'mixed' | null;
  elapsedMs: number;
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

export function RunSummary(): React.ReactElement | null {
  const running = useAppStore((s) => s.running);
  const navigate = useAppStore((s) => s.navigate);
  const notify = useNotifier();
  const wasRunning = useRef(false);
  const [summary, setSummary] = useState<RunSummaryData | null>(null);

  useEffect(() => {
    if (running) {
      wasRunning.current = true;
      setSummary(null);
      return;
    }
    if (!wasRunning.current) return;
    wasRunning.current = false;
    const state = useAppStore.getState();
    if (state.error !== null || state.stopRequested) return;
    const elapsedMs =
      state.runEndedAt !== null && state.runStartedAt !== null
        ? Math.max(0, state.runEndedAt - state.runStartedAt)
        : 0;
    setSummary({
      files: state.changedFiles.length,
      outputTokens: state.lastUsage?.outputTokens ?? 0,
      tokenSource: state.lastUsage?.tokenSource ?? null,
      elapsedMs,
    });
    notify('success', 'Run complete');
  }, [running, notify]);

  if (running || summary === null) return null;

  return (
    <div className="run-summary" role="status" aria-label="Run summary">
      <div className="run-summary-body">
        <span className="run-summary-title">Run complete</span>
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
