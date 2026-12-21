import { useEffect, useMemo, useState } from 'react';
import type React from 'react';
import { type AgentTask, deriveAgentTasks } from '../../state/slices/tasks.js';
import { sessionDisplayTitle } from '../../state/slices/workspace.js';
import { useAppStore } from '../../state/store.js';
import { Button, EmptyState, IconListChecks } from '../../ui/index.js';
import './tasks.css';

function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function useTickingNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

const STATUS_META: Record<AgentTask['status'], { label: string; glyph: string }> = {
  running: { label: 'Running', glyph: '\u25CC' },
  queued: { label: 'Queued', glyph: '\u00b7' },
  blocked: { label: 'Blocked', glyph: '!' },
};

const STATUS_ORDER: AgentTask['status'][] = ['running', 'queued', 'blocked'];

function truncate(text: string, max: number): string {
  const single = text.replace(/\s+/g, ' ');
  return single.length > max ? `${single.slice(0, max - 1)}\u2026` : single;
}

export function TasksView(): React.ReactElement {
  const running = useAppStore((s) => s.running);
  const id = useAppStore((s) => s.id);
  const messages = useAppStore((s) => s.messages);
  const sessions = useAppStore((s) => s.sessions);
  const overrides = useAppStore((s) => s.sessionOverrides);
  const agentActions = useAppStore((s) => s.agentActions);
  const runStartedAt = useAppStore((s) => s.runStartedAt);
  const pendingPermission = useAppStore((s) => s.pendingPermission);
  const stopSession = useAppStore((s) => s.stopSession);
  const startSession = useAppStore((s) => s.startSession);
  const cwd = useAppStore((s) => s.cwd);
  const navigate = useAppStore((s) => s.navigate);
  const queue = useAppStore((s) => s.queue);
  const queuePaused = useAppStore((s) => s.queuePaused);
  const toggleQueuePaused = useAppStore((s) => s.toggleQueuePaused);
  const removeQueued = useAppStore((s) => s.removeQueued);
  const generation = useAppStore((s) => s.sessionGeneration);
  const starting = useAppStore((s) => s.startingSession);
  const stopping = useAppStore((s) => s.stopRequested);

  const sessionTitle =
    id === null ? 'Session' : sessionDisplayTitle({ sessionId: id, messages, sessions, overrides });
  const prompt = messages.findLast((m) => m.role === 'user')?.text ?? null;
  const currentAction = agentActions.find((a) => a.status === 'running')?.label ?? null;

  const tasks = useMemo(
    () =>
      deriveAgentTasks({
        running,
        sessionId: id,
        sessionTitle,
        prompt,
        currentAction,
        runStartedAt,
        pendingPermission,
        // The composer's real follow-up queue, scoped to the session and
        // workspace each entry was stamped with at enqueue time.
        queued: queue.map((entry) => ({
          id: entry.id,
          title: truncate(entry.text, 120),
          status: 'queued' as const,
          sessionId: entry.cwd === cwd ? (entry.sessionId ?? undefined) : undefined,
          currentAction:
            entry.sessionId !== id || entry.cwd !== cwd || entry.generation !== generation
              ? 'Held for a previous session'
              : queuePaused
                ? 'Queue paused'
                : undefined,
          startedAt: entry.createdAt,
        })),
      }),
    [
      running,
      id,
      sessionTitle,
      prompt,
      currentAction,
      runStartedAt,
      pendingPermission,
      queue,
      queuePaused,
      cwd,
      generation,
    ],
  );

  const hasActive = tasks.length > 0;
  const now = useTickingNow(hasActive);

  if (tasks.length === 0) {
    return (
      <main className="tasks-view">
        <h2 className="tasks-title">Tasks</h2>
        <EmptyState
          className="tasks-empty"
          icon={<IconListChecks size={24} />}
          title="No agent work right now"
          description="Running, queued and blocked agent work will appear here."
          action={
            cwd.length === 0 ? (
              <Button onClick={() => navigate({ name: 'projects' })}>Browse projects</Button>
            ) : (
              <Button loading={starting} onClick={() => void startSession(cwd)}>
                New session
              </Button>
            )
          }
        />
      </main>
    );
  }

  return (
    <main className="tasks-view">
      <h2 className="tasks-title">Tasks</h2>
      <div className="tasks-sections">
        {STATUS_ORDER.map((status) => {
          const group = tasks.filter((t) => t.status === status);
          if (group.length === 0) return null;
          return (
            <section
              key={status}
              className={`tasks-section tasks-section-${status}`}
              aria-label={STATUS_META[status].label}
            >
              <div className="tasks-section-label">
                <span className="tasks-section-glyph" aria-hidden="true">
                  {STATUS_META[status].glyph}
                </span>
                {STATUS_META[status].label}
                {status === 'queued' ? (
                  <Button size="sm" variant="secondary" onClick={toggleQueuePaused}>
                    {queuePaused ? 'Resume queue' : 'Pause queue'}
                  </Button>
                ) : null}
              </div>
              {group.map((task) => {
                const elapsed =
                  task.startedAt !== undefined && task.status !== 'queued'
                    ? Math.max(0, now - task.startedAt)
                    : null;
                return (
                  <article key={task.id} className="task-card" data-testid={`task-${task.id}`}>
                    <div className="task-card-title">{task.title}</div>
                    {task.prompt !== undefined ? (
                      <div className="task-card-prompt" title={task.prompt}>
                        {truncate(task.prompt, 120)}
                      </div>
                    ) : null}
                    <dl className="task-card-details">
                      {task.sessionId !== undefined ? (
                        <div className="task-detail">
                          <dt>Session</dt>
                          <dd>{task.sessionId.slice(0, 8)}</dd>
                        </div>
                      ) : null}
                      {task.currentAction !== undefined ? (
                        <div className="task-detail">
                          <dt>Current action</dt>
                          <dd>{task.currentAction}</dd>
                        </div>
                      ) : null}
                      {elapsed !== null ? (
                        <div className="task-detail">
                          <dt>Elapsed</dt>
                          <dd>{formatElapsed(elapsed)}</dd>
                        </div>
                      ) : null}
                    </dl>
                    <div className="task-card-actions">
                      {id !== null && task.sessionId === id ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => navigate({ name: 'chat', sessionId: id })}
                        >
                          Open session
                        </Button>
                      ) : null}
                      {task.status === 'queued' ? (
                        <Button variant="ghost" size="sm" onClick={() => removeQueued(task.id)}>
                          Remove from queue
                        </Button>
                      ) : (
                        <Button
                          variant="danger"
                          size="sm"
                          loading={stopping}
                          disabled={task.sessionId === undefined || task.sessionId !== id}
                          onClick={() => {
                            if (task.sessionId !== undefined) void stopSession(task.sessionId);
                          }}
                        >
                          {stopping ? 'Stopping…' : 'Stop'}
                        </Button>
                      )}
                    </div>
                  </article>
                );
              })}
            </section>
          );
        })}
      </div>
    </main>
  );
}
