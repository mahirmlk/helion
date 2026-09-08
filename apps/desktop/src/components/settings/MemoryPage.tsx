import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { SettingsPage, SettingsRow, SettingsSection, DisabledControl } from './fields.js';
import { Toggle } from '../../ui/index.js';

function formatTokens(count: number): string {
  return count.toLocaleString('en-US');
}

const MEMORY_FEATURES = [
  {
    id: 'conversationMemory',
    title: 'Conversation memory',
    description: 'Carry context across messages in a session.',
  },
  {
    id: 'projectMemory',
    title: 'Project memory',
    description: 'Remember facts about this project between sessions.',
  },
  {
    id: 'autoCompaction',
    title: 'Automatic compaction',
    description: 'Compress the conversation when the context fills up.',
  },
  {
    id: 'pinnedContext',
    title: 'Pinned context',
    description: 'Keep selected files always in context.',
  },
] as const;

export function MemoryPage(): React.ReactElement {
  const lastUsage = useAppStore((s) => s.lastUsage);

  return (
    <SettingsPage title="Memory & Context">
      <SettingsSection title="Context usage">
        {lastUsage !== null ? (
          <>
            <SettingsRow
              title="Tokens this session"
              description={`${formatTokens(lastUsage.inputTokens)} in · ${formatTokens(lastUsage.outputTokens)} out`}
            >
              <span>{formatTokens(lastUsage.inputTokens + lastUsage.outputTokens)}</span>
            </SettingsRow>
            <SettingsRow title="Cost this session" description="Reported by the provider.">
              <span>${lastUsage.costUsd.toFixed(4)}</span>
            </SettingsRow>
          </>
        ) : (
          <p className="settings-hint">
            Start a session and send a message to see context usage.
          </p>
        )}
      </SettingsSection>

      <SettingsSection title="Memory">
        {MEMORY_FEATURES.map((feature) => (
          <SettingsRow
            key={feature.id}
            title={feature.title}
            description={feature.description}
          >
            <DisabledControl reason="Not yet available">
              <Toggle checked={false} disabled onChange={() => undefined} />
            </DisabledControl>
          </SettingsRow>
        ))}
      </SettingsSection>
    </SettingsPage>
  );
}
