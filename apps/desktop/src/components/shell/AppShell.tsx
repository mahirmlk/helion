import { Suspense, lazy, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import {
  getShortcutsSnapshot,
  isCapturing,
  matchesEvent,
  subscribeShortcuts,
} from '../../lib/shortcuts.js';
import { type AppInfo, getAppInfo, getSidecarStatus } from '../../state/ipc.js';
import type { Route } from '../../state/slices/navigation.js';
import { useAppStore } from '../../state/store.js';
import { IconPanelRight } from '../../ui/icons.js';
import { Drawer, IconButton, ToastHost } from '../../ui/index.js';
import { PermissionModal } from '../PermissionModal.js';
import { StatusBar } from '../StatusBar.js';
import { ActivityView } from '../activity/ActivityView.js';
import { ChatView } from '../chat/ChatView.js';
import { OverlayHost } from '../overlays/OverlayHost.js';
import { TasksView } from '../tasks/TasksView.js';
import { HomeView } from '../views/HomeView.js';
import { ProjectsView } from '../views/ProjectsView.js';
import { SettingsView } from '../views/SettingsView.js';
import { ContextSidebar } from './ContextSidebar.js';
import { GlobalHeader } from './GlobalHeader.js';
import { NavigationRail } from './NavigationRail.js';
import {
  UTILITY_DEFAULT_PCT,
  UTILITY_MAX_PCT,
  UTILITY_MIN_PCT,
  UtilityPanel,
  useUtilityPanelState,
} from './UtilityPanel.js';
import { contextPanelSizes, useLayoutMode } from './layout.js';
import './shell.css';

const ArtifactsView = lazy(async () => {
  const module = await import('../artifacts/ArtifactsView.js');
  return { default: module.ArtifactsView };
});
const FilesWorkspace = lazy(async () => {
  const module = await import('../files/FilesWorkspace.js');
  return { default: module.FilesWorkspace };
});

type SidecarStatus = 'checking' | 'ready' | 'starting' | 'missing' | 'unknown';

export function AppShell(): React.ReactElement {
  const route = useAppStore((s) => s.route);
  const { mode, width } = useLayoutMode();
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [sidecar, setSidecar] = useState<SidecarStatus>('checking');
  const [contextOpen, setContextOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const utility = useUtilityPanelState();
  const shortcuts = useSyncExternalStore(subscribeShortcuts, getShortcutsSnapshot);
  const toggleSidebar = useCallback((): void => {
    setSidebarCollapsed((collapsed) => !collapsed);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const info = await getAppInfo();
        if (!cancelled) setAppInfo(info);
      } catch (err) {
        if (!cancelled) console.warn('get_app_info failed', err);
      }
      try {
        // Real sidecar facts, not host ping: missing binary blocks the
        // banner state; present-but-unacknowledged is "starting" while
        // a session startup is in flight.
        const status = await getSidecarStatus();
        if (!cancelled) {
          setSidecar(!status.binaryPresent ? 'missing' : status.ready ? 'ready' : 'starting');
        }
      } catch (err) {
        if (!cancelled) {
          console.warn('sidecar status failed', err);
          setSidecar('unknown');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isCapturing()) return;
      if (matchesEvent(event, shortcuts.toggleUtilityPanel)) {
        event.preventDefault();
        utility.toggle();
        return;
      }
      if (matchesEvent(event, shortcuts.toggleSidebar)) {
        event.preventDefault();
        if (mode === 'narrow') setContextOpen((open) => !open);
        else toggleSidebar();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [shortcuts, mode, utility.toggle, toggleSidebar]);

  const ctx = contextPanelSizes(width);
  const showUtility = mode === 'wide' && !utility.collapsed;
  const mainDefaultSize =
    100 - (sidebarCollapsed ? 0 : ctx.defaultSize) - (showUtility ? UTILITY_DEFAULT_PCT : 0);
  const main = <MainWorkspace route={route} />;

  return (
    <div className="app-shell">
      <GlobalHeader
        appInfo={appInfo}
        sidecar={sidecar}
        layoutMode={mode}
        onToggleContext={() => setContextOpen((open) => !open)}
      />
      {sidecar === 'missing' ? <SidecarMissingBanner info={appInfo} /> : null}
      <div className="app-body">
        <NavigationRail />
        <div className="app-workspace">
          {mode === 'narrow' ? (
            main
          ) : (
            <>
              <PanelGroup
                direction="horizontal"
                autoSaveId={`helion-shell-${mode}`}
                className="shell-panels"
              >
                {!sidebarCollapsed ? (
                  <>
                    <Panel
                      defaultSize={ctx.defaultSize}
                      minSize={ctx.minSize}
                      maxSize={ctx.maxSize}
                    >
                      <ContextSidebar />
                    </Panel>
                    <PanelResizeHandle className="subtle-divider" />
                  </>
                ) : null}
                <Panel defaultSize={mainDefaultSize} minSize={35}>
                  {main}
                </Panel>
                {showUtility ? (
                  <>
                    <PanelResizeHandle className="subtle-divider" />
                    <Panel
                      defaultSize={UTILITY_DEFAULT_PCT}
                      minSize={UTILITY_MIN_PCT}
                      maxSize={UTILITY_MAX_PCT}
                    >
                      <UtilityPanel
                        tab={utility.tab}
                        onTabChange={utility.setTab}
                        onCollapse={() => utility.setCollapsed(true)}
                      />
                    </Panel>
                  </>
                ) : null}
              </PanelGroup>
              {mode === 'wide' && utility.collapsed ? (
                <div className="utility-rail" data-testid="utility-rail">
                  <IconButton
                    label="Open utility panel"
                    onClick={() => utility.setCollapsed(false)}
                  >
                    <IconPanelRight size={16} />
                  </IconButton>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
      <Drawer
        open={mode === 'narrow' && contextOpen}
        onClose={() => setContextOpen(false)}
        title="Context"
        side="left"
      >
        <ContextSidebar />
      </Drawer>
      <StatusBar />
      <PermissionModal />
      <OverlayHost />
      <ToastHost />
    </div>
  );
}

function MainWorkspace({ route }: { route: Route }): React.ReactElement {
  switch (route.name) {
    case 'home':
      return <HomeView />;
    case 'chat':
      return <ChatView />;
    case 'files':
      return (
        <Suspense fallback={<WorkspaceLoading label="Loading files…" />}>
          <FilesWorkspace />
        </Suspense>
      );
    case 'settings':
      return <SettingsView />;
    case 'projects':
      return <ProjectsView />;
    case 'activity':
      return <ActivityView />;
    case 'artifacts':
      return (
        <Suspense fallback={<WorkspaceLoading label="Loading artifacts…" />}>
          <ArtifactsView />
        </Suspense>
      );
    case 'tasks':
      return <TasksView />;
  }
}

function WorkspaceLoading({ label }: { label: string }): React.ReactElement {
  return (
    <div className="workspace-loading" role="status">
      {label}
    </div>
  );
}

function SidecarMissingBanner({ info }: { info: AppInfo | null }): React.ReactElement {
  return (
    <div data-testid="sidecar-missing-banner" className="sidecar-banner">
      <strong>Helion sidecar not found.</strong> Build it with <code>bun run build:sidecar</code>{' '}
      and restart the desktop, or set the <code>HELION_SIDECAR_PATH</code> env var.{' '}
      {info?.sandboxStatus?.shellAllowed === false ? '(OS sandbox unavailable.)' : ''}
    </div>
  );
}
