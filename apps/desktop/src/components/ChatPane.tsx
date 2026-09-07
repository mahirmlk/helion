import { Markdown } from '@helion/ui';
import { useState } from 'react';
import { useAppStore } from '../state/store.js';

export function ChatPane(): React.ReactElement {
  const messages = useAppStore((s) => s.messages);
  const running = useAppStore((s) => s.running);
  const error = useAppStore((s) => s.error);
  const cwd = useAppStore((s) => s.cwd);
  const sendUserMessage = useAppStore((s) => s.sendUserMessage);
  const stopSession = useAppStore((s) => s.stopSession);
  const [draft, setDraft] = useState('');

  const onSend = (): void => {
    const text = draft.trim();
    if (text.length === 0 || running) return;
    setDraft('');
    void sendUserMessage(text);
  };

  return (
    <section
      className="pane"
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        background: 'var(--bg-primary)',
        color: 'var(--text-primary)',
        overflow: 'hidden',
      }}
    >
      <div className="pane-header">
        <span className="pane-header-title">Chat</span>
        <span style={{ color: 'var(--text-tertiary)', fontSize: 11 }}>
          {running ? 'Working' : cwd ? 'Ready' : 'No project'}
        </span>
        <span
          aria-hidden="true"
          className={running ? 'status-dot-running' : undefined}
          style={{
            width: 6,
            height: 6,
            marginLeft: 'auto',
            borderRadius: '50%',
            background: running
              ? 'var(--accent-amber)'
              : cwd
                ? 'var(--accent-emerald)'
                : 'var(--text-tertiary)',
            boxShadow: running ? '0 0 12px rgb(251 191 36 / 70%)' : undefined,
          }}
        />
      </div>
      <div
        className="chat-scroll"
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
          <div className="empty-state">
            <div className="empty-state-card">
              <div
                style={{
                  color: 'var(--accent-blue)',
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: '0.12em',
                  textTransform: 'uppercase',
                }}
              >
                Helion workspace
              </div>
              <h2 className="empty-state-title">A calm place to build</h2>
              <p className="empty-state-copy">
                {cwd
                  ? 'Ask Helion to inspect files, explain code, or make a change.'
                  : 'Open a project folder from the sidebar to start a session.'}
              </p>
              {cwd ? (
                <div className="suggestion-list" aria-label="Suggested prompts">
                  {['Explain this repo', 'Find a bug', 'Summarize changes'].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="suggestion-chip"
                      onClick={() => setDraft(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
        {messages.map((m) => (
          <MessageRow key={m.id} message={m} />
        ))}
        {error ? (
          <div role="alert" style={{ color: 'var(--accent-rose)', fontSize: 12 }}>
            error: {error}
          </div>
        ) : null}
      </div>
      <div className="composer">
        <label htmlFor="chat-composer" style={visuallyHidden}>
          Message Helion
        </label>
        <textarea
          id="chat-composer"
          value={draft}
          onChange={(e) => setDraft(e.target.value.slice(0, 4000))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              onSend();
            }
          }}
          placeholder={running ? 'agent is running…' : 'Ask Helion anything…'}
          aria-describedby="chat-composer-hint"
          rows={1}
          disabled={running || !cwd}
          style={{
            width: '100%',
            maxHeight: 120,
            fontFamily: 'var(--font-mono)',
            fontSize: 13,
            lineHeight: 1.4,
            resize: 'vertical',
          }}
        />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
          <span id="chat-composer-hint" style={{ color: 'var(--text-tertiary)', fontSize: 11 }}>
            Ctrl/Cmd + Enter to send
          </span>
          <span
            aria-live="polite"
            style={{ marginLeft: 'auto', color: 'var(--text-secondary)', fontSize: 11 }}
          >
            {!cwd ? 'Open a project first' : running ? 'Agent is working…' : `${draft.length}/4000`}
          </span>
          {running ? (
            <button
              type="button"
              onClick={() => void stopSession()}
              style={{
                minHeight: 32,
                padding: '6px 12px',
                background: 'transparent',
                color: 'var(--accent-rose)',
                border: '1px solid var(--accent-rose)',
                borderRadius: 5,
                fontWeight: 600,
                cursor: 'pointer',
                fontSize: 12,
              }}
            >
              Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={onSend}
              disabled={draft.trim().length === 0 || !cwd}
              aria-label="Send message"
              style={{
                width: 32,
                height: 32,
                padding: 0,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                background:
                  draft.trim().length === 0 || !cwd ? 'var(--bg-tertiary)' : 'var(--accent-blue)',
                color:
                  draft.trim().length === 0 || !cwd ? 'var(--text-tertiary)' : 'var(--bg-primary)',
                border: 'none',
                borderRadius: '50%',
                cursor: draft.trim().length === 0 || !cwd ? 'not-allowed' : 'pointer',
              }}
            >
              <SendIcon />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function MessageRow(props: {
  message: import('../state/types.js').ChatMessage;
}): React.ReactElement {
  const m = props.message;
  const palette: Record<string, { bg: string; label: string }> = {
    user: { bg: 'rgb(96 165 250 / 10%)', label: 'you' },
    assistant: { bg: 'transparent', label: 'helion' },
    system: { bg: 'rgb(255 255 255 / 4%)', label: 'system' },
    tool: { bg: 'rgb(255 255 255 / 4%)', label: 'tool' },
    error: { bg: 'rgb(251 113 133 / 10%)', label: 'error' },
    info: { bg: 'rgb(255 255 255 / 4%)', label: 'info' },
    permission: { bg: 'rgb(251 191 36 / 10%)', label: 'permission' },
    thinking: { bg: 'transparent', label: '⋯' },
  };
  const p = palette[m.role] ?? palette.info!;
  return (
    <div className={`message-row message-row-${m.role}`} style={{ background: p.bg, fontSize: 13 }}>
      <div className="message-label">
        {p.label}
        {m.streaming ? ' …' : ''}
      </div>
      {m.role === 'assistant' ? (
        <Markdown text={m.text} {...(m.streaming ? { streaming: true } : {})} />
      ) : (
        <div style={{ whiteSpace: 'pre-wrap', fontFamily: 'var(--font-mono)', fontSize: 12 }}>
          {m.text}
        </div>
      )}
    </div>
  );
}

const visuallyHidden: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
};

function SendIcon(): React.ReactElement {
  return (
    <svg
      aria-hidden="true"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m22 2-7 20-4-9-9-4Z" />
      <path d="M22 2 11 13" />
    </svg>
  );
}
