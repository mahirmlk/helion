import { useState } from 'react';
import type React from 'react';
import type { AgentAction } from '../../state/slices/chat.js';
import { useAppStore } from '../../state/store.js';

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const totalSeconds = Math.floor(ms / 1000);
  const mm = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const ss = String(totalSeconds % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function hasDetail(action: AgentAction): boolean {
  return (
    (action.output !== undefined && action.output.length > 0) || action.durationMs !== undefined
  );
}

export function AgentActivity(): React.ReactElement | null {
  const actions = useAppStore((s) => s.agentActions);
  const running = useAppStore((s) => s.running);
  const setOpenFile = useAppStore((s) => s.setOpenFile);
  const navigate = useAppStore((s) => s.navigate);
  const [expanded, setExpanded] = useState(false);
  const [openDetails, setOpenDetails] = useState<ReadonlySet<string>>(new Set());

  if (actions.length === 0) return null;
  const runningAction = actions.find((a) => a.status === 'running');
  const summary = running ? (runningAction?.label ?? 'Working') : 'Worked on this run';
  const totalMs = actions.reduce((sum, a) => sum + (a.durationMs ?? 0), 0);

  const toggleDetail = (id: string): void => {
    setOpenDetails((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <section className="agent-activity" aria-label="Agent activity">
      <button
        type="button"
        className="agent-activity-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <span
          className={running ? 'agent-activity-dot agent-activity-dot-live' : 'agent-activity-dot'}
          aria-hidden="true"
        />
        <span className="agent-activity-summary">{summary}</span>
        <span className="agent-activity-count">
          {'\u00b7'} {actions.length} {actions.length === 1 ? 'action' : 'actions'}
          {totalMs > 0 ? ` \u00b7 ${formatDuration(totalMs)}` : ''}
        </span>
      </button>
      {expanded ? (
        <ul className="agent-activity-list">
          {actions.map((action) => {
            const detailOpen = openDetails.has(action.id);
            return (
              <li
                key={action.id}
                className={`agent-activity-item agent-activity-item-${action.status}`}
              >
                <span className="agent-activity-glyph" aria-hidden="true">
                  {action.status === 'done'
                    ? '\u2713'
                    : action.status === 'error'
                      ? '\u2717'
                      : '\u25CC'}
                </span>
                {action.target !== null ? (
                  (() => {
                    const target: string = action.target;
                    return (
                      <button
                        type="button"
                        className="agent-activity-file"
                        title={`Open ${target}`}
                        onClick={() => {
                          setOpenFile({
                            path: target,
                            content: '',
                            dirty: false,
                            loadedAt: Date.now(),
                          });
                          navigate({ name: 'files' });
                        }}
                      >
                        {action.label}
                      </button>
                    );
                  })()
                ) : (
                  <span className="agent-activity-label">{action.label}</span>
                )}
                {hasDetail(action) ? (
                  <>
                    <button
                      type="button"
                      className="agent-activity-detail-toggle"
                      aria-expanded={detailOpen}
                      aria-label={`${detailOpen ? 'Hide' : 'Show'} details for ${action.label}`}
                      onClick={() => toggleDetail(action.id)}
                    >
                      {detailOpen ? 'Hide' : 'Details'}
                    </button>
                  </>
                ) : null}
                {detailOpen && hasDetail(action) ? (
                  <span className="agent-activity-detail">
                    <span className="agent-activity-detail-meta">
                      {action.toolName}
                      {action.durationMs !== undefined
                        ? ` \u00b7 ${formatDuration(action.durationMs)}`
                        : ''}
                    </span>
                    {action.output !== undefined && action.output.length > 0 ? (
                      <pre className="agent-activity-detail-output">{action.output}</pre>
                    ) : null}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
