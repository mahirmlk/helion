import { formatRelativeTime, formatTokens } from '@helion/ui';
import { useEffect, useState } from 'react';
import { type AppInfo, getAppInfo } from '../state/ipc.js';
import { useAppStore } from '../state/store.js';

const STATUS_COLORS: Record<'idle' | 'running' | 'error', string> = {
  idle: 'var(--text-tertiary)',
  running: 'var(--accent-emerald)',
  error: 'var(--accent-rose)',
};

export function StatusBar(): React.ReactElement {
  const id = useAppStore((s) => s.id);
  const model = useAppStore((s) => s.model);
  const running = useAppStore((s) => s.running);
  const error = useAppStore((s) => s.error);
  const lastUsage = useAppStore((s) => s.lastUsage);
  const cwd = useAppStore((s) => s.cwd);
  const [now, setNow] = useState(Date.now());
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const info = await getAppInfo();
        if (!cancelled) setAppInfo(info);
      } catch {
        // best effort
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const status: 'idle' | 'running' | 'error' = error ? 'error' : running ? 'running' : 'idle';
  const color = STATUS_COLORS[status];

  return (
    <div className="status-bar">
      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span
          style={{
            display: 'inline-block',
            width: 8,
            height: 8,
            borderRadius: '50%',
            background: color,
          }}
        />
        <span style={{ color }}>{status}</span>
      </span>
      <span className="status-bar-item">model: {model ?? '\u2014'}</span>
      <span className="status-bar-item">session: {id ?? '\u2014'}</span>
      <span
        className="status-bar-item"
        style={{ color: 'var(--text-tertiary)', maxWidth: 260 }}
        title={cwd}
      >
        cwd: {cwd || '\u2014'}
      </span>
      {lastUsage ? (
        <span>
          tokens: {formatTokens(lastUsage.inputTokens + lastUsage.outputTokens)} (in{' '}
          {formatTokens(lastUsage.inputTokens)} / out {formatTokens(lastUsage.outputTokens)})
        </span>
      ) : null}
      {lastUsage && lastUsage.costUsd > 0 ? (
        <span>cost: ${lastUsage.costUsd.toFixed(4)}</span>
      ) : null}
      <span className="status-bar-item" style={{ marginLeft: 'auto' }}>
        {`helion v${appInfo?.version ?? '\u2014'}`}
        {' \u00b7 '}
        {appInfo?.sandboxStatus?.backend ?? 'unknown'}
        {lastUsage ? ` \u00b7 last update: ${formatRelativeTime(now - 1000, now)}` : ''}
      </span>
      {error ? <span style={{ color: 'var(--accent-rose)' }}>error: {error}</span> : null}
    </div>
  );
}
