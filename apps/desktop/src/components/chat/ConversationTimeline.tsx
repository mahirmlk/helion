import { useMemo } from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { scrollIntoViewRespectingMotion } from '../../lib/reduced-motion.js';

const TIMELINE_MIN_PROMPTS = 5;
const EXCERPT_LENGTH = 64;

function excerpt(text: string): string {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length > EXCERPT_LENGTH ? `${single.slice(0, EXCERPT_LENGTH - 1)}\u2026` : single;
}

function timeLabel(at: number): string {
  try {
    return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function ConversationTimeline(): React.ReactElement | null {
  const messages = useAppStore((s) => s.messages);
  const prompts = useMemo(() => messages.filter((m) => m.role === 'user'), [messages]);

  if (prompts.length < TIMELINE_MIN_PROMPTS) return null;

  return (
    <nav className="conversation-timeline" aria-label="Conversation timeline">
      {prompts.map((prompt) => {
        const label = `${timeLabel(prompt.createdAt)}\n${excerpt(prompt.text)}`;
        return (
          <button
            key={prompt.id}
            type="button"
            className="conversation-timeline-marker"
            data-timeline={label}
            aria-label={`Jump to prompt at ${timeLabel(prompt.createdAt)}: ${excerpt(prompt.text)}`}
            onClick={() => {
              const target = document.getElementById(`hl-msg-${prompt.id}`);
              if (target !== null && typeof target.scrollIntoView === 'function') {
                scrollIntoViewRespectingMotion(target, 'start');
              }
            }}
          />
        );
      })}
    </nav>
  );
}
