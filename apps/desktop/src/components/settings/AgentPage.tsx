import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Button } from '../../ui/index.js';
import { SettingsPage, SettingsRow, SettingsSection } from './fields.js';

/**
 * Effective agent behavior, stated plainly. There are no retry,
 * iteration-limit, or confirmation switches in this build — the rows
 * below describe what the runtime actually does.
 */
export function AgentPage(): React.ReactElement {
  const sessionMode = useAppStore((s) => s.sessionMode);
  const navigate = useAppStore((s) => s.navigate);

  return (
    <SettingsPage title="Agent">
      <SettingsSection title="Execution">
        <SettingsRow
          title="Mode"
          description={
            sessionMode === 'plan'
              ? 'This session proposes tools and never executes them. Starting Build is an explicit new session.'
              : 'Build executes approved tools. Plan mode is chosen per session in the composer.'
          }
        >
          <span>{sessionMode === 'plan' ? 'Plan' : 'Build'}</span>
        </SettingsRow>
        <SettingsRow
          title="Tool timeout"
          description="An approved tool execution stops after 10 minutes. Time spent waiting for your permission decision does not count."
        >
          <span>10 min execution</span>
        </SettingsRow>
        <SettingsRow
          title="Retries"
          description="Provider requests retry at most three times, with backoff, and only before any output has started streaming."
        >
          <span>Bounded</span>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Permissions">
        <SettingsRow
          title="Approval model"
          description="Exact actions are approved once, for this chat, or for this project after explicit review. Rules in permissions.json decide automatically where configured."
        >
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate({ name: 'settings', section: 'permissions' })}
          >
            Review approvals
          </Button>
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
