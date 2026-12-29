import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { perfMark, perfSpan } from '../../lib/perf.js';
import { loadJson, saveJson } from '../../lib/persist.js';
import {
  getShortcutsSnapshot,
  isCapturing,
  matchesEvent,
  subscribeShortcuts,
} from '../../lib/shortcuts.js';
import { type AppInfo, getAppInfo, getSidecarStatus } from '../../state/ipc.js';
import type { Route } from '../../state/slices/navigation.js';
import { useAppStore } from '../../state/store.js';
import { Drawer, ToastHost } from '../../ui/index.js';
import { PermissionModal } from '../PermissionModal.js';
import { ActivityView } from '../activity/ActivityView.js';
import { ChatView } from '../chat/ChatView.js';
import { OverlayHost } from '../overlays/OverlayHost.js';
import {
  DEFAULT_ACCENT,
  applyAccent,
  applyDensity,
  applyFontScale,
  applyMotion,
  getAccentPreset,
} from '../settings/apply-appearance.js';
import { prefNumber, prefString } from '../settings/prefs.js';
import { TasksView } from '../tasks/TasksView.js';
import { HomeView } from '../views/HomeView.js';
import { ProjectsView } from '../views/ProjectsView.js';
import { SettingsSectionColumn, SettingsView } from '../views/SettingsView.js';
import { ContextSidebar } from './ContextSidebar.js';
import { GlobalHeader, type SidecarStatus } from './GlobalHeader.js';
import { NavigationRail } from './NavigationRail.js';
import { UtilityPanel, useUtilityPanelState } from './UtilityPanel.js';
import {
  type SidebarPreferences,
  contextPanelSizes,
  parseSidebarPreferences,
  resolveSidebarCollapsed,
  useLayoutMode,
  utilityPanelSizes,
  withSidebarCollapsed,
} from './layout.js';
import './shell.css';

const ArtifactsView = lazy(async () => {
  const module = await import('../artifacts/ArtifactsView.js');
  return { default: module.ArtifactsView };
});
const FilesWorkspace = lazy(async () => {
  const module = await import('../files/FilesWorkspace.js');
  return { default: module.FilesWorkspace };
});

const SHELL_STORAGE_KEY = 'helion.shell.v1';

function loadSidebarPreferences(): SidebarPreferences {
  return parseSidebarPreferences(loadJson<unknown>(SHELL_STORAGE_KEY, {}));
}

function saveSidebarPreferences(prefs: SidebarPreferences): void {
  saveJson(SHELL_STORAGE_KEY, {
    sidebarCollapsedByMode: prefs.byMode,
    ...(prefs.legacy !== undefined ? { sidebarCollapsed: prefs.legacy } : {}),
  });
}

export function useSidecarStatus(): SidecarStatus {
  const starting = useAppStore((s) => s.startingSession);
  const id = useAppStore((s) => s.id);
  const [status, setStatus] = useState<SidecarStatus>('checking');
  const measured = useRef(false);
  useEffect(() => {
    let cancelled = false;
    void getSidecarStatus()
      .then((snapshot) => {
        if (cancelled) return;
        if (!snapshot.binaryPresent) setStatus('missing');
        else if (starting) setStatus('starting');
        else if (id && snapshot.connected && snapshot.ready && snapshot.sessionId === id)
          setStatus('ready');
        else setStatus(snapshot.connected ? 'unknown' : 'idle');
        if (!measured.current) {
          measured.current = true;
          perfSpan('sidecar_status_ready', 'app_mount');
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.warn('sidecar status failed', err);
        setStatus('unknown');
      });
    return () => {
      cancelled = true;
    };
  }, [starting, id]);
  return status;
}

export function AppShell(): React.ReactElement {
  const route = useAppStore((s) => s.route);
  const { mode, width } = useLayoutMode();
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [sidebarPrefs, setSidebarPrefs] = useState<SidebarPreferences>(loadSidebarPreferences);
  // Collapse is remembered per width range (§6): wide and medium each keep
  // their own choice; ranges without one inherit the legacy preference.
  const sidebarCollapsed = resolveSidebarCollapsed(sidebarPrefs, mode);
  const [sheet, setSheet] = useState<'context' | 'utility' | null>(null);
  const utility = useUtilityPanelState();
  const shortcuts = useSyncExternalStore(subscribeShortcuts, getShortcutsSnapshot);

  const panelsMode = mode === 'wide' || mode === 'medium';
  const isSettings = route.name === 'settings';
  const hasProject = useAppStore((s) => Boolean(s.cwd));
  const showNavigation = !hasProject && !isSettings;
  const canInspect = hasProject && !isSettings;

  useEffect(() => {
    if (mode === 'wide' || (mode === 'medium' && sheet === 'context')) setSheet(null);
  }, [mode, sheet]);

  useEffect(
    () =>
      useAppStore.subscribe((current, previous) => {
        if (current.route !== previous.route || current.activeOverlay !== previous.activeOverlay)
          setSheet(null);
      }),
    [],
  );

  const setSidebarCollapsed = useCallback(
    (collapsed: boolean): void => {
      setSidebarPrefs((prev) => {
        const next = withSidebarCollapsed(prev, mode, collapsed);
        saveSidebarPreferences(next);
        return next;
      });
    },
    [mode],
  );

  const toggleSessions = useCallback((): void => {
    if (panelsMode) {
      setSidebarCollapsed(!sidebarCollapsed);
    } else {
      setSheet((current) => (current === 'context' ? null : 'context'));
    }
  }, [panelsMode, setSidebarCollapsed, sidebarCollapsed]);

  const toggleUtility = useCallback((): void => {
    if (!canInspect) return;
    if (mode === 'wide') {
      utility.toggle();
    } else {
      setSheet((current) => (current === 'utility' ? null : 'utility'));
    }
  }, [mode, utility.toggle, canInspect]);

  useEffect(() => {
    const { density, prefs } = useAppStore.getState();
    applyDensity(density);
    applyAccent(getAccentPreset(prefString(prefs, 'accent', DEFAULT_ACCENT)));
    applyFontScale(prefNumber(prefs, 'fontScale', 1));
    const motion = prefString(prefs, 'motion', 'full');
    applyMotion(motion === 'off' || motion === 'reduced' ? motion : 'full');
    perfMark('app_mount');
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf === 'function') {
      raf.call(globalThis, () => perfSpan('mount_to_first_frame', 'app_mount'));
    }
    let cancelled = false;
    (async () => {
      try {
        const info = await getAppInfo();
        if (!cancelled) {
          setAppInfo(info);
          perfSpan('app_info_ready', 'app_mount');
        }
      } catch (err) {
        if (!cancelled) console.warn('get_app_info failed', err);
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
        toggleUtility();
        return;
      }
      if (matchesEvent(event, shortcuts.toggleSidebar)) {
        event.preventDefault();
        toggleSessions();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [shortcuts, toggleUtility, toggleSessions]);

  const sidecar = useSidecarStatus();
  const ctx = contextPanelSizes(width);
  const util = utilityPanelSizes(width);
  const showUtilityPanel = canInspect && mode === 'wide' && !utility.collapsed;
  const leftColumnOpen = panelsMode && !sidebarCollapsed && !showNavigation;
  const mainDefaultSize =
    100 - (leftColumnOpen ? ctx.defaultSize : 0) - (showUtilityPanel ? util.defaultSize : 0);
  const main = <MainWorkspace route={route} externalNav={leftColumnOpen && isSettings} />;
  const leftColumn = isSettings ? (
    <SettingsSectionColumn />
  ) : showNavigation ? (
    <NavigationRail expanded />
  ) : (
    <ContextSidebar />
  );

  return (
    <div className="app-shell">
      <GlobalHeader
        appInfo={appInfo}
        sidecar={sidecar}
        sessionsOpen={panelsMode ? !sidebarCollapsed : sheet === 'context'}
        canInspect={canInspect}
        utilityOpen={mode === 'wide' ? !utility.collapsed : sheet === 'utility'}
        onToggleSessions={toggleSessions}
        onToggleUtility={toggleUtility}
      />
      {sidecar === 'missing' ? <SidecarMissingBanner info={appInfo} /> : null}
      <div className="app-body">
        <NavigationRail expanded={showNavigation && panelsMode && !sidebarCollapsed} />
        <div className="app-workspace">
          {panelsMode ? (
            <PanelGroup
              direction="horizontal"
              autoSaveId={`helion-shell-${mode}`}
              className="shell-panels"
            >
              {leftColumnOpen ? (
                <>
                  <Panel
                    id="context"
                    order={1}
                    defaultSize={ctx.defaultSize}
                    minSize={ctx.minSize}
                    maxSize={ctx.maxSize}
                  >
                    {leftColumn}
                  </Panel>
                  <PanelResizeHandle className="subtle-divider" />
                </>
              ) : null}
              <Panel id="workspace" order={2} defaultSize={mainDefaultSize} minSize={35}>
                {main}
              </Panel>
              {showUtilityPanel ? (
                <>
                  <PanelResizeHandle className="subtle-divider" />
                  <Panel
                    id="inspector"
                    order={3}
                    defaultSize={util.defaultSize}
                    minSize={util.minSize}
                    maxSize={util.maxSize}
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
          ) : (
            main
          )}
        </div>
      </div>
      <Drawer
        open={!panelsMode && sheet === 'context'}
        onClose={() => setSheet(null)}
        title={isSettings ? 'Settings' : showNavigation ? 'Navigation' : 'Sessions'}
        side="left"
      >
        {leftColumn}
      </Drawer>
      <Drawer
        open={canInspect && mode !== 'wide' && sheet === 'utility'}
        onClose={() => setSheet(null)}
        title="Utility panel"
        side="right"
      >
        <UtilityPanel
          tab={utility.tab}
          onTabChange={utility.setTab}
          onCollapse={() => setSheet(null)}
        />
      </Drawer>
      <PermissionModal />
      <OverlayHost />
      <ToastHost />
    </div>
  );
}

function MainWorkspace({
  route,
  externalNav,
}: {
  route: Route;
  externalNav: boolean;
}): React.ReactElement {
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
      return <SettingsView externalNav={externalNav} />;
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
