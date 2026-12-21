import { useMemo, useState } from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import {
  Button,
  EmptyState,
  IconActivity,
  IconAlert,
  IconCheck,
  SegmentedControl,
  Spinner,
} from '../../ui/index.js';
import { openCodeFile } from '../files/open.js';
import {
  type ActivityFilter,
  deriveActivityEvents,
  filterActivityEvents,
  formatActivityTime,
} from './deriveActivity.js';
import './activity.css';

const FILTER_OPTIONS: { value: ActivityFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'agent', label: 'Agent' },
  { value: 'files', label: 'Files' },
  { value: 'terminal', label: 'Terminal' },
  { value: 'errors', label: 'Errors' },
  { value: 'permissions', label: 'Permissions' },
];

const FILTER_LABELS: Record<ActivityFilter, string> = {
  all: 'activity',
  agent: 'agent events',
  files: 'file events',
  terminal: 'terminal events',
  errors: 'errors',
  permissions: 'permission events',
};

export function ActivityView(): React.ReactElement {
  const messages = useAppStore((s) => s.messages);
  const agentActions = useAppStore((s) => s.agentActions);
  const changedFiles = useAppStore((s) => s.changedFiles);
  const pendingPermission = useAppStore((s) => s.pendingPermission);
  const navigate = useAppStore((s) => s.navigate);
  const [filter, setFilter] = useState<ActivityFilter>('all');

  const events = useMemo(
    () =>
      deriveActivityEvents({
        messages,
        agentActions,
        changedFiles,
        pendingPermission,
        now: Date.now(),
      }),
    [messages, agentActions, changedFiles, pendingPermission],
  );
  const visible = useMemo(() => filterActivityEvents(events, filter), [events, filter]);

  return (
    <main className="activity-view">
      <div className="activity-toolbar">
        <h2 className="activity-title">Activity</h2>
        <SegmentedControl
          aria-label="Activity filter"
          options={FILTER_OPTIONS}
          value={filter}
          onChange={setFilter}
        />
      </div>
      {events.length === 0 ? (
        <EmptyState
          className="activity-empty"
          icon={<IconActivity size={24} />}
          title="No activity yet"
          description="Helion's actions, file changes and permission requests will appear here as it works."
          action={
            <Button
              onClick={() => navigate({ name: 'chat', sessionId: useAppStore.getState().id ?? '' })}
            >
              Back to chat
            </Button>
          }
        />
      ) : visible.length === 0 ? (
        <EmptyState
          className="activity-empty"
          title={`No ${FILTER_LABELS[filter]} yet`}
          description="Events of this kind will appear here when they happen."
          action={
            <Button variant="secondary" onClick={() => setFilter('all')}>
              Show all activity
            </Button>
          }
        />
      ) : (
        <ol className="activity-timeline" aria-label="Agent activity timeline">
          {visible.map((event) => {
            const content = (
              <>
                <span className="activity-time">{formatActivityTime(event.at)}</span>
                <span
                  className={`activity-glyph activity-glyph-${event.status}`}
                  aria-hidden="true"
                >
                  {event.status === 'running' ? (
                    <Spinner size={16} />
                  ) : event.status === 'error' ? (
                    <IconAlert />
                  ) : (
                    <IconCheck />
                  )}
                </span>
                <span className="activity-label">{event.label}</span>
              </>
            );
            const target: string | null = event.target;
            return (
              <li key={event.id} className={`activity-item activity-item-${event.category}`}>
                {target !== null ? (
                  <button
                    type="button"
                    className="activity-row activity-row-link"
                    title={`Open ${target}`}
                    onClick={() => openCodeFile(target)}
                  >
                    {content}
                  </button>
                ) : (
                  <div className="activity-row">{content}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </main>
  );
}
