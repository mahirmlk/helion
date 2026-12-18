import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { SettingsPage, SettingsRow, SettingsSection } from './fields.js';

function formatTokens(count: number): string {
  return count.toLocaleString('en-US');
}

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

      <SettingsSection title="How context is kept">
        <SettingsRow
          title="Conversation context"
          description="The session transcript is carried between turns and persisted in the session store."
        >
          <span>Session transcript</span>
        </SettingsRow>
        <SettingsRow
          title="Project rules"
          description="Repository rules are included as untrusted context after the operator instructions; they never outrank them."
        >
          <span>rules.md / AGENTS.md</span>
        </SettingsRow>
        <SettingsRow
          title="Compaction"
          description="When the context budget fills, older assistant/tool history is summarized in the background while user messages and instructions are kept verbatim."
        >
          <span>Automatic at budget</span>
        </SettingsRow>
        <SettingsRow
          title="Pinned context"
          description="Pinning files into context is not available in this build. Attach files explicitly in the composer instead."
        >
          <span>Not available</span>
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
