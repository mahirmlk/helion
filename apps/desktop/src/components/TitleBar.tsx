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

  return (
    <header
      data-testid="title-bar"
      style={{
        height: 38,
        minHeight: 38,
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '0 12px',
        background: 'var(--bg-secondary)',
        borderBottom: '1px solid var(--border-subtle)',
        color: 'var(--text-secondary)',
        fontSize: 11,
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
      <button
        type="button"
        aria-label="Open settings"
        title="Settings"
        style={{
          width: 24,
          height: 24,
          padding: 0,
          border: '1px solid transparent',
          borderRadius: 4,
          background: 'transparent',
          color: 'var(--text-secondary)',
          cursor: 'pointer',
          fontSize: 15,
        }}
      >
        <SettingsIcon />
      </button>
    </header>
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
