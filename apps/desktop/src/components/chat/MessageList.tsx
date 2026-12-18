import { useMemo } from 'react';
import { useAppStore } from '../../state/store.js';
import type { ChatMessage } from '../../state/types.js';
import { AssistantMessage } from './AssistantMessage.js';
import { HighlightedText, useChatSearch } from './ChatSearch.js';
import { RunSummary } from './RunSummary.js';
import { UserMessage } from './UserMessage.js';

export function MessageList(): React.ReactElement {
  const messages = useAppStore((s) => s.messages);
  const search = useChatSearch();
  const query = search?.query ?? '';
  const activeMessageId = search?.activeMessageId ?? null;
  // Derived once per messages array; row components are memoized on
  // message identity, so a streaming flush only re-renders the live tail.
  const visible = useMemo(
    () =>
      messages.filter(
        (m) => !(m.role === 'info' && m.toolName !== undefined) && m.role !== 'permission',
      ),
    [messages],
  );
  const lastUserText = useMemo(
    () => messages.findLast((m) => m.role === 'user')?.text ?? '',
    [messages],
  );
  return (
    <div className="message-list">
      {visible.map((m) => (
        <div key={m.id} id={`hl-msg-${m.id}`} className="message-anchor">
          {m.role === 'user' ? (
            <UserMessage message={m} />
          ) : m.role === 'assistant' ? (
            <AssistantMessage message={m} lastUserText={lastUserText} />
          ) : m.role === 'error' ? (
            <div role="alert" className="message-error">
              <HighlightedText text={m.text} query={query} active={m.id === activeMessageId} />
            </div>
          ) : (
            <div className="message-note">
              <HighlightedText text={m.text} query={query} active={m.id === activeMessageId} />
            </div>
          )}
        </div>
      ))}
      <RunSummary />
    </div>
  );
}

export type { ChatMessage };
