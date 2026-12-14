import { useEffect, useState } from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Button } from '../../ui/index.js';

function ElapsedTimer({ since }: { since: number }): React.ReactElement {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');
  return (
    <span className="run-header-elapsed">
      Elapsed {mm}:{ss}
    </span>
  );
}

export function RunHeader(): React.ReactElement | null {
  const running = useAppStore((s) => s.running);
  const stopRequested = useAppStore((s) => s.stopRequested);
  const sessionId = useAppStore((s) => s.id);
  const error = useAppStore((s) => s.error);
  const runStartedAt = useAppStore((s) => s.runStartedAt);
  const runEndedAt = useAppStore((s) => s.runEndedAt);
  const changedFiles = useAppStore((s) => s.changedFiles);
  const agentActions = useAppStore((s) => s.agentActions);
  const messages = useAppStore((s) => s.messages);
  const stopSession = useAppStore((s) => s.stopSession);
  const sendUserMessage = useAppStore((s) => s.sendUserMessage);
  const navigate = useAppStore((s) => s.navigate);
  const [inspecting, setInspecting] = useState(false);

  if (running) {
    return (
      <div className="run-header run-header-working">
        <span className="run-dot run-dot-working" aria-hidden="true" />
        <div className="run-header-info">
          <span className="run-header-title">{stopRequested ? 'Stopping' : 'Working'}</span>
          <ElapsedTimer since={runStartedAt ?? Date.now()} />
        </div>
        <Button
          variant="danger"
          size="sm"
          disabled={!sessionId || stopRequested}
          onClick={() => {
            if (sessionId && !stopRequested) void stopSession(sessionId);
          }}
        >
          {stopRequested ? 'Stopping…' : 'Stop'}
        </Button>
      </div>
    );
  }

  if (error !== null) {
    const lastUserText = [...messages].reverse().find((m) => m.role === 'user')?.text ?? '';
    return (
      <div className="run-header run-header-failed">
        <span className="run-dot run-dot-failed" aria-hidden="true" />
        <div className="run-header-info">
          <span className="run-header-title">Needs attention</span>
          <span className="run-header-detail">{error}</span>
          {inspecting ? (
            <ul className="run-header-inspect">
              {agentActions.map((action) => (
                <li key={action.id}>{action.label}</li>
              ))}
            </ul>
          ) : null}
        </div>
        <span className="run-header-actions">
          <Button variant="secondary" size="sm" onClick={() => setInspecting((value) => !value)}>
            Inspect
          </Button>
          <Button
            size="sm"
            disabled={lastUserText.length === 0}
            onClick={() => void sendUserMessage(lastUserText)}
          >
            Retry
          </Button>
        </span>
      </div>
    );
  }

  if (runEndedAt !== null) {
    return (
      <div className="run-header run-header-completed">
        <span className="run-dot run-dot-completed" aria-hidden="true" />
        <div className="run-header-info">
          <span className="run-header-title">Completed</span>
          <span className="run-header-detail">
            {changedFiles.length > 0
              ? `${changedFiles.length} ${changedFiles.length === 1 ? 'file' : 'files'} changed`
              : 'Run finished'}
          </span>
        </div>
        {changedFiles.length > 0 ? (
          <Button variant="secondary" size="sm" onClick={() => navigate({ name: 'files' })}>
            Review changes
          </Button>
        ) : null}
      </div>
    );
  }

  return null;
}
