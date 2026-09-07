import { useEffect, useState } from 'react';
import { useAppStore } from '../state/store.js';

function basename(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
  const slash = normalized.lastIndexOf('/');
  return slash === -1 ? normalized : normalized.slice(slash + 1);
}

export function TitleBar(): React.ReactElement {
  const cwd = useAppStore((s) => s.cwd);
  const id = useAppStore((s) => s.id);
  const model = useAppStore((s) => s.model);
  const usage = useAppStore((s) => s.lastUsage);
  const running = useAppStore((s) => s.running);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setSettingsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen]);

  return (
    <header
      data-testid="title-bar"
      className="title-bar"
      style={{
        height: 42,
        minHeight: 42,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '0 14px',
        background: 'linear-gradient(180deg, rgb(17 24 43 / 92%), rgb(17 24 43 / 68%))',
        borderBottom: '1px solid var(--border-subtle)',
        color: 'var(--text-secondary)',
        fontSize: 12,
      }}
    >
      <span style={{ color: 'var(--text-primary)', fontWeight: 600, letterSpacing: '0.01em' }}>
        Helion
      </span>
      <span aria-hidden="true" style={{ color: 'var(--text-tertiary)' }}>
        ·
      </span>
      <span
        title={cwd || undefined}
        style={{
          maxWidth: 240,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {cwd ? basename(cwd) : 'no project'}
      </span>
      <span aria-hidden="true" style={{ color: 'var(--text-tertiary)' }}>
        ·
      </span>
      <span style={{ fontFamily: 'var(--font-mono)' }}>{id ?? 'no session'}</span>
      <span style={{ marginLeft: 'auto', fontFamily: 'var(--font-mono)' }}>
        {model ?? 'no model'}
        {usage && usage.costUsd > 0 ? ` · $${usage.costUsd.toFixed(4)}` : ''}
      </span>
      <div className="titlebar-actions">
        <span className={`titlebar-state ${running ? 'titlebar-state-running' : ''}`}>
          <span aria-hidden="true" className="titlebar-state-dot" />
          {running ? 'Running' : 'Ready'}
        </span>
        <button
          type="button"
          aria-label="Open settings"
          aria-expanded={settingsOpen}
          title="Settings"
          className="icon-button"
          onClick={() => setSettingsOpen((open) => !open)}
          style={{ fontSize: 15 }}
        >
          <SettingsIcon />
        </button>
        {settingsOpen ? (
          <QuickSettings model={model} cwd={cwd} onClose={() => setSettingsOpen(false)} />
        ) : null}
      </div>
    </header>
  );
}

function QuickSettings(props: {
  model: string | null;
  cwd: string;
  onClose: () => void;
}): React.ReactElement {
  return (
    <dialog open className="quick-settings" aria-label="Quick settings">
      <div className="quick-settings-heading">
        <span>Quick settings</span>
        <button
          type="button"
          className="icon-button"
          aria-label="Close settings"
          onClick={props.onClose}
        >
          <CloseIcon />
        </button>
      </div>
      <div className="quick-settings-row">
        <span>Appearance</span>
        <span className="quick-settings-value">
          <span className="settings-swatch" />
          Dark
        </span>
      </div>
      <div className="quick-settings-row">
        <span>Model</span>
        <span className="quick-settings-value">{props.model ?? 'Not selected'}</span>
      </div>
      <div className="quick-settings-row">
        <span>Workspace</span>
        <span className="quick-settings-value quick-settings-path" title={props.cwd}>
          {props.cwd ? basename(props.cwd) : 'None'}
        </span>
      </div>
      <div className="quick-settings-footer">⌘ / Ctrl + Enter sends a message</div>
    </dialog>
  );
}

function SettingsIcon(): React.ReactElement {
  return (
    <svg
      aria-hidden="true"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" />
      <path d="m19.4 15 .1.1a2 2 0 1 1-2.8 2.8l-.1-.1a2 2 0 0 0-3.4 1.4v.3a2 2 0 1 1-4 0v-.2a2 2 0 0 0-3.4-1.4l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A2 2 0 0 0 1.6 12a2 2 0 0 0 1.4-3.4l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A2 2 0 0 0 9.2 4.4H9a2 2 0 1 1 4 0v.2a2 2 0 0 0 3.4 1.4l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A2 2 0 0 0 20.6 12a2 2 0 0 0-1.2 3Z" />
    </svg>
  );
}

function CloseIcon(): React.ReactElement {
  return (
    <svg
      aria-hidden="true"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  );
}
