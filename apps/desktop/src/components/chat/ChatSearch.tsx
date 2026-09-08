import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { scrollIntoViewRespectingMotion } from '../../lib/reduced-motion.js';
import type { ChatMessage } from '../../state/types.js';

export type ChatSearchState = {
  query: string;
  activeMessageId: string | null;
};

const ChatSearchContext = createContext<ChatSearchState | null>(null);

export function useChatSearch(): ChatSearchState | null {
  return useContext(ChatSearchContext);
}

export function countOccurrences(text: string, query: string): number {
  if (query.length === 0) return 0;
  const lowered = text.toLowerCase();
  const needle = query.toLowerCase();
  let count = 0;
  let from = 0;
  for (;;) {
    const idx = lowered.indexOf(needle, from);
    if (idx === -1) break;
    count += 1;
    from = idx + needle.length;
  }
  return count;
}

export function searchableText(message: ChatMessage): string {
  return message.text;
}

function searchMatches(messages: readonly ChatMessage[], query: string): string[] {
  const ids: string[] = [];
  for (const message of messages) {
    const count = countOccurrences(searchableText(message), query);
    for (let i = 0; i < count; i += 1) ids.push(message.id);
  }
  return ids;
}

export function HighlightedText({
  text,
  query,
  active,
}: {
  text: string;
  query: string;
  active: boolean;
}): React.ReactElement {
  if (query.length === 0 || !text.toLowerCase().includes(query.toLowerCase())) {
    return <>{text}</>;
  }
  const parts: React.ReactElement[] = [];
  const lowered = text.toLowerCase();
  const needle = query.toLowerCase();
  let from = 0;
  let key = 0;
  for (;;) {
    const idx = lowered.indexOf(needle, from);
    if (idx === -1) break;
    if (idx > from) parts.push(<span key={key}>{text.slice(from, idx)}</span>);
    key += 1;
    parts.push(
      <mark key={key} className={active ? 'chat-find-hit chat-find-hit-active' : 'chat-find-hit'}>
        {text.slice(idx, idx + needle.length)}
      </mark>,
    );
    from = idx + needle.length;
  }
  if (from < text.length) parts.push(<span key={key}>{text.slice(from)}</span>);
  return <>{parts}</>;
}

export function ChatSearchProvider({ children }: { children: ReactNode }): React.ReactElement {
  const open = useAppStore((s) => s.findInChatOpen);
  const setFindInChatOpen = useAppStore((s) => s.setFindInChatOpen);
  const messages = useAppStore((s) => s.messages);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  const matches = useMemo(() => searchMatches(messages, query.trim()), [messages, query]);
  const total = matches.length;
  const clampedIndex = total === 0 ? 0 : Math.min(activeIndex, total - 1);
  const activeMessageId = total === 0 ? null : matches[clampedIndex] ?? null;

  useEffect(() => {
    if (total > 0 && activeIndex >= total) setActiveIndex(total - 1);
  }, [total, activeIndex]);

  useEffect(() => {
    if (!open || activeMessageId === null) return;
    const target = document.getElementById(`hl-msg-${activeMessageId}`);
    if (target !== null && typeof target.scrollIntoView === 'function') {
      scrollIntoViewRespectingMotion(target, 'center');
    }
  }, [open, activeMessageId]);

  const state = useMemo<ChatSearchState>(
    () => ({ query: query.trim(), activeMessageId }),
    [query, activeMessageId],
  );

  const step = (delta: number): void => {
    if (total === 0) return;
    const next = (clampedIndex + delta + total) % total;
    setActiveIndex(next);
  };

  return (
    <ChatSearchContext.Provider value={state}>
      {open ? (
        <div className="chat-find" role="search" aria-label="Find in conversation">
          <input
            className="chat-find-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.shiftKey) {
                e.preventDefault();
                step(-1);
                return;
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                step(1);
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setFindInChatOpen(false);
              }
            }}
            placeholder="Find in conversation"
            aria-label="Find in conversation"
            autoFocus
          />
          <span className="chat-find-count" aria-live="polite">
            {total === 0 ? '0/0' : `${clampedIndex + 1}/${total}`}
          </span>
          <button
            type="button"
            className="chat-find-close"
            aria-label="Close find bar"
            onClick={() => setFindInChatOpen(false)}
          >
            Esc
          </button>
        </div>
      ) : null}
      {children}
    </ChatSearchContext.Provider>
  );
}
