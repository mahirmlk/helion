import { useState } from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';

export function AgentActivity(): React.ReactElement | null {
  const actions = useAppStore((s) => s.agentActions);
  const running = useAppStore((s) => s.running);
  const setOpenFile = useAppStore((s) => s.setOpenFile);
  const navigate = useAppStore((s) => s.navigate);
  const [expanded, setExpanded] = useState(false);

  if (actions.length === 0) return null;
  const runningAction = actions.find((a) => a.status === 'running');
  const summary = running ? (runningAction?.label ?? 'Working') : 'Worked on this run';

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
        </span>
      </button>
      {expanded ? (
        <ul className="agent-activity-list">
          {actions.map((action) => (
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
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
