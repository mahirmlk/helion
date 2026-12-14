import { formatTokens } from '@helion/ui';
import { useEffect, useState } from 'react';
import { type AppInfo, getAppInfo } from '../state/ipc.js';
import { deriveAgentStatus } from '../state/slices/workspace.js';
import { useAppStore } from '../state/store.js';
import { Popover, StatusDot } from '../ui/index.js';

const STATUS_META = {
  ready: { label: 'Ready', tone: 'success' as const },
  working: { label: 'Working', tone: 'accent' as const },
  'needs-attention': { label: 'Needs attention', tone: 'danger' as const },
};

export function StatusBar(): React.ReactElement {
  const id = useAppStore((s) => s.id);
  const model = useAppStore((s) => s.model);
  const running = useAppStore((s) => s.running);
  const error = useAppStore((s) => s.error);
  const pendingPermission = useAppStore((s) => s.pendingPermission);
  const lastUsage = useAppStore((s) => s.lastUsage);
  const cwd = useAppStore((s) => s.cwd);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const info = await getAppInfo();
        if (!cancelled) setAppInfo(info);
      } catch {
        return;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const status = deriveAgentStatus({
    running,
    error,
    hasPendingPermission: pendingPermission !== null,
  });
  const meta = STATUS_META[status];
  const totalTokens = lastUsage
    ? lastUsage.inputTokens +
      lastUsage.cacheReadTokens +
      lastUsage.cacheCreationTokens +
      lastUsage.outputTokens
    : null;

  return (
    <footer className="status-bar">
      <button
        type="button"
        className="status-bar-summary"
        aria-expanded={detailsOpen}
        aria-haspopup="dialog"
        onClick={() => setDetailsOpen((open) => !open)}
      >
        <StatusDot tone={meta.tone} pulse={status === 'working'} label={`Status: ${meta.label}`} />
        <span className={`status-bar-label status-bar-label-${status}`}>{meta.label}</span>
        {totalTokens !== null ? (
          <span className="status-bar-item">{formatTokens(totalTokens)} tokens</span>
        ) : null}
        <span className="status-bar-item">{model ?? '\u2014'}</span>
      </button>
      {error ? (
        <span role="alert" className="status-bar-error">
          error: {error}
        </span>
      ) : null}
      <span className="status-bar-end">{`helion v${appInfo?.version ?? '\u2014'} \u00b7 ${appInfo?.sandboxStatus?.backendName ?? 'unknown'}`}</span>
      <Popover
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        aria-label="Session status"
        className="status-popover"
        style={{ position: 'fixed', left: 8, bottom: 36 }}
      >
        <div className="status-popover-row">
          <span className="status-popover-label">Model</span>
          <span>{model ?? '\u2014'}</span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Tokens</span>
          <span>
            {totalTokens !== null ? formatTokens(totalTokens) : '\u2014'}
            {lastUsage
              ? ` \u00b7 ${lastUsage.tokenSource} in ${formatTokens(lastUsage.inputTokens + lastUsage.cacheReadTokens + lastUsage.cacheCreationTokens)} / out ${formatTokens(lastUsage.outputTokens)}`
              : ''}
          </span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Cost</span>
          <span>
            {lastUsage
              ? lastUsage.costSource === 'catalog_estimate'
                ? `~$${lastUsage.costUsd.toFixed(4)} estimate`
                : 'Unavailable'
              : '\u2014'}
          </span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Runtime</span>
          <span>{meta.label}</span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Sandbox</span>
          <span>{appInfo?.sandboxStatus?.backendName ?? 'unknown'}</span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Shell policy</span>
          <span>
            {appInfo?.sandboxStatus?.shellAllowed === false
              ? 'Disabled by default'
              : appInfo?.sandboxStatus
                ? 'Allowed by policy'
                : 'unknown'}
          </span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Containment</span>
          <span>{appInfo?.sandboxStatus?.guarantee ?? 'unknown'}</span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Version</span>
          <span>{appInfo ? `helion v${appInfo.version}` : '\u2014'}</span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Session</span>
          <span>{id ?? '\u2014'}</span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Directory</span>
          <span>{cwd || '\u2014'}</span>
        </div>
      </Popover>
    </footer>
  );
}
