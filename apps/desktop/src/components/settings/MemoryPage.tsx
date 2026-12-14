import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Toggle } from '../../ui/index.js';
import { DisabledControl, SettingsPage, SettingsRow, SettingsSection } from './fields.js';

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
              description={`${lastUsage.tokenSource} tokens · ${formatTokens(lastUsage.inputTokens + lastUsage.cacheReadTokens + lastUsage.cacheCreationTokens)} in (${formatTokens(lastUsage.cacheReadTokens)} cache read, ${formatTokens(lastUsage.cacheCreationTokens)} cache write) · ${formatTokens(lastUsage.outputTokens)} out`}
            >
              <span>
                {formatTokens(
                  lastUsage.inputTokens +
                    lastUsage.cacheReadTokens +
                    lastUsage.cacheCreationTokens +
                    lastUsage.outputTokens,
                )}
              </span>
            </SettingsRow>
            <SettingsRow
              title="Cost this session"
              description="Provider billing is not available in this usage event."
            >
              <span>
                {lastUsage.costSource === 'catalog_estimate'
                  ? `~$${lastUsage.costUsd.toFixed(4)} estimate`
                  : 'Unavailable'}
              </span>
            </SettingsRow>
          </>
        ) : (
          <p className="settings-hint">Start a session and send a message to see context usage.</p>
        )}
      </SettingsSection>

      <SettingsSection title="Memory">
        {MEMORY_FEATURES.map((feature) => (
          <SettingsRow key={feature.id} title={feature.title} description={feature.description}>
            <DisabledControl reason="Not yet available">
              <Toggle checked={false} disabled onChange={() => undefined} />
            </DisabledControl>
          </SettingsRow>
        ))}
      </SettingsSection>
    </SettingsPage>
  );
}
