import { useEffect, useState } from 'react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { ChatPane } from './components/ChatPane.js';
import { EditorPane } from './components/EditorPane.js';
import { PermissionModal } from './components/PermissionModal.js';
import { Sidebar } from './components/Sidebar.js';
import { StatusBar } from './components/StatusBar.js';
import { TitleBar } from './components/TitleBar.js';
import { type AppInfo, getAppInfo, ping } from './state/ipc.js';

type SidecarStatus = 'checking' | 'ready' | 'missing' | 'unknown';

export function App(): React.ReactElement {
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [sidecar, setSidecar] = useState<SidecarStatus>('checking');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const info = await getAppInfo();
        if (!cancelled) setAppInfo(info);
      } catch (err) {
        if (!cancelled) {
          console.warn('get_app_info failed', err);
        }
      }
      try {
        await ping();
        if (!cancelled) setSidecar('ready');
      } catch (err) {
        if (!cancelled) {
          console.warn('ping failed; sidecar missing?', err);
          setSidecar('missing');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div
      className="app-shell"
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        width: '100vw',
        background: 'var(--bg-primary)',
        color: 'var(--text-primary)',
      }}
    >
      <TitleBar />
      {sidecar === 'missing' ? <SidecarMissingBanner info={appInfo} /> : null}
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        <PanelGroup direction="horizontal" autoSaveId="helion-main">
          <Panel defaultSize={18} minSize={12} maxSize={32}>
            <Sidebar />
          </Panel>
          <PanelResizeHandle
            className="subtle-divider"
            style={{
              width: 4,
              background: 'var(--border-subtle)',
              cursor: 'col-resize',
            }}
          />
          <Panel defaultSize={52} minSize={28}>
            <ChatPane />
          </Panel>
          <PanelResizeHandle
            className="subtle-divider"
            style={{
              width: 4,
              background: 'var(--border-subtle)',
              cursor: 'col-resize',
            }}
          />
          <Panel defaultSize={30} minSize={18} maxSize={60}>
            <EditorPane />
          </Panel>
        </PanelGroup>
      </div>
      <StatusBar />
      <PermissionModal />
    </div>
  );
}

function SidecarMissingBanner({ info }: { info: AppInfo | null }): React.ReactElement {
  return (
    <div
      data-testid="sidecar-missing-banner"
      style={{
        padding: '8px 12px',
        background: 'rgba(234, 179, 8, 0.15)',
        color: '#fde68a',
        fontSize: 12,
        borderBottom: '1px solid rgba(234, 179, 8, 0.4)',
        fontFamily: 'ui-monospace, monospace',
      }}
    >
      <strong>Helion sidecar not found.</strong> Build it with{' '}
      <code style={{ background: 'rgba(0,0,0,0.3)', padding: '0 4px', borderRadius: 3 }}>
        bun run build:sidecar
      </code>{' '}
      and restart the desktop, or set the <code>HELION_SIDECAR_PATH</code> env var.{' '}
      {info?.sandboxStatus?.backend ? `(${info.sandboxStatus.backend} sandbox detected.)` : ''}
    </div>
  );
}

export default App;
