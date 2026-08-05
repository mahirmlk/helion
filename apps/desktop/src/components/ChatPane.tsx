import { Markdown } from '@helion/ui';
import { useState } from 'react';
import { useAppStore } from '../state/store.js';

export function ChatPane(): React.ReactElement {
  const messages = useAppStore((s) => s.messages);
  const running = useAppStore((s) => s.running);
  const error = useAppStore((s) => s.error);
  const sendUserMessage = useAppStore((s) => s.sendUserMessage);
  const stopSession = useAppStore((s) => s.stopSession);
  const [draft, setDraft] = useState('');

  const onSend = (): void => {
    const text = draft.trim();
    if (text.length === 0) return;
    setDraft('');
    void sendUserMessage(text);
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        background: '#11131a',
        color: '#e5e7eb',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          padding: '8px 12px',
          borderBottom: '1px solid #374151',
          fontSize: 13,
          fontWeight: 600,
          color: '#9ca3af',
          fontFamily: 'system-ui, sans-serif',
        }}
      >
        Chat
      </div>
      <div
        style={{
          flex: 1,
          overflow: 'auto',
          padding: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        {messages.length === 0 ? (
          <div style={{ color: '#6b7280', fontSize: 13 }}>
            Send a message to start. The agent runs in headless mode and streams events back here.
          </div>
        ) : null}
        {messages.map((m) => (
          <MessageRow key={m.id} message={m} />
        ))}
        {error ? <div style={{ color: '#ef4444', fontSize: 12 }}>error: {error}</div> : null}
      </div>
      <div
        style={{
          borderTop: '1px solid #374151',
          padding: 8,
          display: 'flex',
          gap: 8,
        }}
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              onSend();
            }
          }}
          placeholder={running ? 'agent is running\u2026' : 'ask helion\u2026'}
          style={{
            flex: 1,
            padding: '8px 10px',
            background: '#0b0d12',
            color: '#e5e7eb',
            border: '1px solid #374151',
            borderRadius: 4,
            fontFamily: 'ui-monospace, monospace',
            fontSize: 13,
          }}
        />
        {running ? (
          <button
            type="button"
            onClick={() => void stopSession()}
            style={{
              padding: '8px 12px',
              background: '#ef4444',
              color: '#0b0d12',
              border: 'none',
              borderRadius: 4,
              fontWeight: 600,
              cursor: 'pointer',
              fontSize: 13,
            }}
          >
            Stop
          </button>
        ) : (
          <button
            type="button"
            onClick={onSend}
            disabled={draft.trim().length === 0}
            style={{
              padding: '8px 16px',
              background: draft.trim().length === 0 ? '#374151' : '#3b82f6',
              color: '#0b0d12',
              border: 'none',
              borderRadius: 4,
              fontWeight: 600,
              cursor: draft.trim().length === 0 ? 'not-allowed' : 'pointer',
            }}
          >
            Send
          </button>
        )}
      </div>
    </div>
  );
}

function MessageRow(props: {
  message: import('../state/types.js').ChatMessage;
}): React.ReactElement {
  const m = props.message;
  const palette: Record<string, { bg: string; label: string }> = {
    user: { bg: 'rgba(59, 130, 246, 0.1)', label: 'you' },
    assistant: { bg: 'transparent', label: 'helion' },
    system: { bg: 'rgba(107, 114, 128, 0.08)', label: 'system' },
    tool: { bg: 'rgba(107, 114, 128, 0.08)', label: 'tool' },
    error: { bg: 'rgba(239, 68, 68, 0.1)', label: 'error' },
    info: { bg: 'rgba(107, 114, 128, 0.08)', label: 'info' },
    permission: { bg: 'rgba(234, 179, 8, 0.1)', label: 'permission' },
  };
  const p = palette[m.role] ?? palette.info!;
  return (
    <div
      style={{
        padding: '6px 10px',
        borderRadius: 4,
        background: p.bg,
        fontSize: 13,
      }}
    >
      <div
        style={{
          fontSize: 11,
          color: '#6b7280',
          marginBottom: 2,
          textTransform: 'uppercase',
          letterSpacing: 0.5,
        }}
      >
        {p.label}
        {m.streaming ? ' \u2026' : ''}
      </div>
      {m.role === 'assistant' ? (
        <Markdown text={m.text} {...(m.streaming ? { streaming: true } : {})} />
      ) : (
        <div
          style={{
            whiteSpace: 'pre-wrap',
            fontFamily: 'ui-monospace, monospace',
            fontSize: 12,
          }}
        >
          {m.text}
        </div>
      )}
    </div>
  );
}
