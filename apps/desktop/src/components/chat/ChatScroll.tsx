import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { IconButton, IconChevronDown } from '../../ui/index.js';

const PIN_THRESHOLD_PX = 48;

function prefersReducedMotion(): boolean {
  if (typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function ChatScroll({ children }: { children: React.ReactNode }): React.ReactElement {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const sessionId = useAppStore((s) => s.id);
  const messages = useAppStore((s) => s.messages);

  const scrollToBottom = useCallback((smooth: boolean): void => {
    const el = scrollRef.current;
    if (el === null) return;
    const behavior = smooth && !prefersReducedMotion() ? 'smooth' : 'auto';
    try {
      if (typeof el.scrollTo === 'function') {
        el.scrollTo({ top: el.scrollHeight, behavior });
        return;
      }
    } catch {
      // fall through to the direct assignment below
    }
    el.scrollTop = el.scrollHeight;
  }, []);

  const handleScroll = useCallback((): void => {
    const el = scrollRef.current;
    if (el === null) return;
    setPinned(el.scrollHeight - el.scrollTop - el.clientHeight < PIN_THRESHOLD_PX);
  }, []);

  // Follow the conversation while the reader is at the bottom: new turns and
  // streaming deltas keep the latest content in view. Scrolling up pauses the
  // follow until the reader jumps back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `messages` is the intentional re-run trigger — every new turn or streaming delta scrolls the newest content into view. It is not read in the body.
  useEffect(() => {
    if (pinned) scrollToBottom(false);
  }, [messages, pinned, scrollToBottom]);

  // Entering another session always lands on its latest message.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `sessionId` is the intentional re-run trigger — switching sessions re-lands the view on the latest message. It is not read in the body.
  useEffect(() => {
    setPinned(true);
    scrollToBottom(false);
  }, [sessionId, scrollToBottom]);

  return (
    <div className="chat-scroll-region">
      <div className="chat-scroll" ref={scrollRef} onScroll={handleScroll}>
        {children}
      </div>
      {pinned ? null : (
        <IconButton
          label="Jump to latest"
          className="chat-jump"
          onClick={() => {
            scrollToBottom(true);
            setPinned(true);
          }}
        >
          <IconChevronDown size={16} />
        </IconButton>
      )}
    </div>
  );
}
