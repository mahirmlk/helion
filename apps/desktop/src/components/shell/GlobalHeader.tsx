import { formatTokens } from '@helion/ui';
import { useEffect, useState } from 'react';
import type React from 'react';
import { useMenuAnchor } from '../../lib/menu-anchor.js';
import { pickProjectFolder } from '../../lib/project-dialog.js';
import { getRecentModels, pushRecentModel } from '../../lib/recent-models.js';
import { type AppInfo, deleteSession } from '../../state/ipc.js';
import { deriveAgentStatus, sessionDisplayTitle } from '../../state/slices/workspace.js';
import { useAppStore } from '../../state/store.js';
import {
  type ThemeSetting,
  getThemeSetting,
  setThemeSetting,
  subscribeToTheme,
} from '../../state/theme.js';
import {
  Badge,
  Button,
  Dialog,
  IconButton,
  IconChevronDown,
  IconClose,
  IconEdit,
  IconLogoMark,
  IconMoreHorizontal,
  IconPanelLeft,
  IconPanelRight,
  IconSearch,
  IconSettings,
  Input,
  Menu,
  type MenuEntry,
  Popover,
  SegmentedControl,
  StatusDot,
} from '../../ui/index.js';
import { useNotifier } from '../overlays/toastBridge.js';
import { RenameDialog } from './RenameDialog.js';

type SidecarStatus = 'checking' | 'ready' | 'starting' | 'missing' | 'unknown';

const STATUS_META = {
  ready: { label: 'Ready', tone: 'success' as const, glyph: '\u25CF' },
  working: { label: 'Working', tone: 'accent' as const, glyph: '\u25CC' },
  'needs-attention': { label: 'Needs attention', tone: 'danger' as const, glyph: '!' },
};

const THEME_OPTIONS: { value: ThemeSetting; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

function basename(p: string): string {
  const norm = p.replace(/\\/g, '/').replace(/\/+$/, '');
  const slash = norm.lastIndexOf('/');
  return slash === -1 ? norm : norm.slice(slash + 1);
}

const MOD_KEY_HINT =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl+K';

export type GlobalHeaderProps = {
  appInfo: AppInfo | null;
  sidecar: SidecarStatus;
  sessionsOpen?: boolean | undefined;
  utilityOpen?: boolean | undefined;
  onToggleSessions(): void;
  onToggleUtility(): void;
};

export function GlobalHeader({
  appInfo,
  sidecar,
  sessionsOpen,
  utilityOpen,
  onToggleSessions,
  onToggleUtility,
}: GlobalHeaderProps): React.ReactElement {
  const id = useAppStore((s) => s.id);
  const model = useAppStore((s) => s.model);
  const cwd = useAppStore((s) => s.cwd);
  const running = useAppStore((s) => s.running);
  const error = useAppStore((s) => s.error);
  const pendingPermission = useAppStore((s) => s.pendingPermission);
  const lastUsage = useAppStore((s) => s.lastUsage);
  const messages = useAppStore((s) => s.messages);
  const sessions = useAppStore((s) => s.sessions);
  const overrides = useAppStore((s) => s.sessionOverrides);
  const projects = useAppStore((s) => s.projects);
  const agentActions = useAppStore((s) => s.agentActions);
  const lastEventLabel = useAppStore((s) => s.lastEventLabel);
  const navigate = useAppStore((s) => s.navigate);
  const startSession = useAppStore((s) => s.startSession);
  const switchToModel = useAppStore((s) => s.switchToModel);
  const renameSession = useAppStore((s) => s.renameSession);
  const togglePin = useAppStore((s) => s.togglePin);
  const archiveSession = useAppStore((s) => s.archiveSession);
  const refreshSessions = useAppStore((s) => s.refreshSessions);
  const openOverlay = useAppStore((s) => s.openOverlay);
  const notify = useNotifier();

  const identityMenu = useMenuAnchor();
  const projectMenu = useMenuAnchor();
  const sessionMenu = useMenuAnchor('right');
  const modelMenu = useMenuAnchor();
  const [statusOpen, setStatusOpen] = useState(false);
  const [quickSettingsOpen, setQuickSettingsOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [switchModelOpen, setSwitchModelOpen] = useState(false);
  const [switchModelValue, setSwitchModelValue] = useState('');
  const [recentModels, setRecentModels] = useState<string[]>(() => getRecentModels());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeSetting>(() => getThemeSetting());

  useEffect(() => subscribeToTheme(setTheme), []);

  const status = deriveAgentStatus({
    running,
    error,
    hasPendingPermission: pendingPermission !== null,
  });
  const statusMeta = STATUS_META[status];
  const sessionTitle =
    id === null
      ? 'No session'
      : sessionDisplayTitle({ sessionId: id, messages, sessions, overrides });
  const pinned = id !== null && overrides[id]?.pinned === true;

  const requestProjectSwitch = (path: string): void => {
    if (running) {
      setPendingSwitch(path);
      return;
    }
    void startSession(path);
  };

  const openProject = async (): Promise<void> => {
    const path = await pickProjectFolder();
    if (path) requestProjectSwitch(path);
  };

  const copySessionId = (): void => {
    if (id === null) return;
    void navigator.clipboard?.writeText(id).catch(() => undefined);
  };

  const confirmDeleteSession = async (): Promise<void> => {
    const sessionId = id;
    if (sessionId === null || cwd.length === 0 || running || deleteBusy) return;
    setDeleteBusy(true);
    try {
      const removed = await deleteSession(cwd, sessionId);
      setConfirmDelete(false);
      if (removed) {
        navigate({ name: 'home' });
      } else {
        notify('error', 'Session was not found. The session list has been refreshed.');
      }
      await refreshSessions();
    } catch (err) {
      setConfirmDelete(false);
      notify('error', err instanceof Error ? err.message : String(err));
    } finally {
      setDeleteBusy(false);
    }
  };

  const confirmSwitchModel = (value: string): void => {
    const trimmed = value.trim();
    if (trimmed.length === 0) return;
    pushRecentModel(trimmed);
    setRecentModels(getRecentModels());
    void switchToModel(trimmed);
    setSwitchModelOpen(false);
  };

  const identityEntries: MenuEntry[] = [
    {
      id: 'new-session',
      label: 'New session',
      disabled: cwd.length === 0,
      onSelect: () => void startSession(cwd),
    },
    { id: 'open-project', label: 'Open project', onSelect: () => void openProject() },
    ...(projects.length > 0
      ? ([
          { kind: 'separator' },
          ...projects.slice(0, 5).map((p) => ({
            id: `project-${p.path}`,
            label: p.name,
            onSelect: () => requestProjectSwitch(p.path),
          })),
        ] as MenuEntry[])
      : []),
    { kind: 'separator' },
    { id: 'home', label: 'Home', onSelect: () => navigate({ name: 'home' }) },
    {
      id: 'settings',
      label: 'Settings',
      onSelect: () => navigate({ name: 'settings', section: 'general' }),
    },
  ];

  const projectEntries: MenuEntry[] = [
    ...projects.slice(0, 6).map((p) => ({
      id: `switch-${p.path}`,
      label: p.path === cwd ? `\u2713 ${p.name}` : p.name,
      onSelect: () => requestProjectSwitch(p.path),
    })),
    { kind: 'separator' },
    { id: 'open-folder', label: 'Open folder\u2026', onSelect: () => void openProject() },
    {
      id: 'copy-path',
      label: 'Copy path',
      disabled: cwd.length === 0,
      onSelect: () => void navigator.clipboard?.writeText(cwd).catch(() => undefined),
    },
  ];

  const sessionEntries: MenuEntry[] = [
    { id: 'rename', label: 'Rename', disabled: id === null, onSelect: () => setRenameOpen(true) },
    {
      id: 'pin',
      label: pinned ? 'Unpin' : 'Pin',
      disabled: id === null,
      onSelect: () => {
        if (id !== null) togglePin(id);
      },
    },
    {
      id: 'archive',
      label: 'Archive',
      disabled: id === null,
      onSelect: () => {
        if (id !== null) archiveSession(id);
      },
    },
    { kind: 'separator' },
    { id: 'copy-id', label: 'Copy ID', disabled: id === null, onSelect: copySessionId },
    { kind: 'separator' },
    { id: 'duplicate', label: 'Duplicate (not yet available)', disabled: true },
    { id: 'export', label: 'Export (not yet available)', disabled: true },
    {
      id: 'delete',
      label: 'Delete',
      danger: true,
      disabled: id === null || running,
      onSelect: () => setConfirmDelete(true),
    },
  ];

  const modelEntries: MenuEntry[] = [
    {
      id: 'current-model',
      label: model ? `Current: ${model}` : 'No model selected',
      disabled: true,
    },
    { kind: 'separator' },
    {
      id: 'switch-model',
      label: 'Switch model\u2026',
      onSelect: () => {
        setSwitchModelValue(model ?? '');
        setSwitchModelOpen(true);
      },
    },
  ];

  const runningAction = agentActions.find((a) => a.status === 'running');

  return (
    <header className="global-header" data-testid="title-bar">
      <div className="header-left">
        <IconButton
          label="Toggle session list"
          aria-expanded={sessionsOpen ?? false}
          onClick={onToggleSessions}
        >
          <IconPanelLeft size={16} />
        </IconButton>
        <button
          type="button"
          className="header-identity"
          aria-haspopup="menu"
          onClick={identityMenu.openFrom}
        >
          <IconLogoMark size={18} />
          <span>Helion</span>
        </button>
        <button
          type="button"
          className="header-project"
          aria-haspopup="menu"
          onClick={projectMenu.openFrom}
          title={cwd || undefined}
        >
          {cwd ? basename(cwd) : 'No project'}
          <IconChevronDown size={16} />
        </button>
        <button
          type="button"
          className="header-session"
          aria-haspopup="menu"
          onClick={sessionMenu.openFrom}
        >
          <span className="header-session-title">{sessionTitle}</span>
          <IconMoreHorizontal size={16} />
        </button>
      </div>
      <button
        type="button"
        className="header-search"
        aria-label="Search or jump to"
        aria-haspopup="dialog"
        onClick={() => openOverlay('commandCenter')}
      >
        <IconSearch size={16} />
        <span className="header-search-placeholder">Search or jump to…</span>
        <span className="header-search-kbd">{MOD_KEY_HINT}</span>
      </button>
      <div className="header-right">
        <button
          type="button"
          className={`header-status header-status-${status}`}
          aria-haspopup="dialog"
          aria-expanded={statusOpen}
          onClick={() => setStatusOpen((open) => !open)}
        >
          <StatusDot
            tone={statusMeta.tone}
            pulse={status === 'working'}
            label={`Agent status: ${statusMeta.label}`}
          />
          <span>{statusMeta.label}</span>
        </button>
        <button
          type="button"
          className="header-model"
          aria-haspopup="menu"
          onClick={modelMenu.openFrom}
        >
          {model ?? 'Model'}
          <IconChevronDown size={16} />
        </button>
        <IconButton label="New session" onClick={() => openOverlay('newSession')}>
          <IconEdit size={16} />
        </IconButton>
        <IconButton
          label="Toggle utility panel"
          aria-expanded={utilityOpen ?? false}
          onClick={onToggleUtility}
        >
          <IconPanelRight size={16} />
        </IconButton>
        <IconButton label="Open settings" onClick={() => setQuickSettingsOpen(true)}>
          <IconSettings size={16} />
        </IconButton>
      </div>

      <Menu
        open={identityMenu.isOpen}
        onClose={identityMenu.close}
        entries={identityEntries}
        aria-label="Helion menu"
        style={identityMenu.fixedStyle}
      />
      <Menu
        open={projectMenu.isOpen}
        onClose={projectMenu.close}
        entries={projectEntries}
        aria-label="Project switcher"
        style={projectMenu.fixedStyle}
      />
      <Menu
        open={sessionMenu.isOpen}
        onClose={sessionMenu.close}
        entries={sessionEntries}
        aria-label="Session actions"
        style={sessionMenu.fixedStyle}
      />
      <Menu
        open={modelMenu.isOpen}
        onClose={modelMenu.close}
        entries={modelEntries}
        aria-label="Model picker"
        style={modelMenu.fixedStyle}
      />

      <Popover
        open={statusOpen}
        onClose={() => setStatusOpen(false)}
        aria-label="Agent status details"
        className="header-status-popover"
      >
        <div className="status-popover-row">
          <span className="status-popover-label">Sidecar</span>
          <Badge
            variant={sidecar === 'ready' ? 'success' : sidecar === 'missing' ? 'error' : 'neutral'}
          >
            {sidecar}
          </Badge>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Model</span>
          <span>{model ?? '\u2014'}</span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Current tool</span>
          <span>{runningAction?.label ?? '\u2014'}</span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Token usage</span>
          <span>
            {lastUsage
              ? `${lastUsage.tokenSource}: ${formatTokens(lastUsage.inputTokens + lastUsage.cacheReadTokens + lastUsage.cacheCreationTokens + lastUsage.outputTokens)} total (in ${formatTokens(lastUsage.inputTokens + lastUsage.cacheReadTokens + lastUsage.cacheCreationTokens)} / out ${formatTokens(lastUsage.outputTokens)})`
              : '\u2014'}
          </span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Cost</span>
          <span>
            {lastUsage
              ? lastUsage.costSource === 'catalog_estimate'
                ? `~$${lastUsage.costUsd.toFixed(4)} estimate`
                : 'Unavailable'
              : '—'}
          </span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Sandbox</span>
          <span>{appInfo?.sandboxStatus?.backendName ?? 'unknown'}</span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Containment</span>
          <span>{appInfo?.sandboxStatus?.guarantee ?? 'unknown'}</span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Session</span>
          <span>{id ?? '—'}</span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Directory</span>
          <span title={cwd || undefined}>{cwd || '—'}</span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Last event</span>
          <span>{lastEventLabel ?? '\u2014'}</span>
        </div>
        <div className="status-popover-row">
          <span className="status-popover-label">Version</span>
          <span>{appInfo ? `helion v${appInfo.version}` : '\u2014'}</span>
        </div>
      </Popover>

      <RenameDialog
        open={renameOpen}
        title="Rename session"
        initialValue={sessionTitle}
        onConfirm={(value) => {
          if (id !== null) renameSession(id, value);
        }}
        onClose={() => setRenameOpen(false)}
      />

      <Dialog
        open={switchModelOpen}
        onClose={() => setSwitchModelOpen(false)}
        title="Switch model"
        onConfirm={() => confirmSwitchModel(switchModelValue)}
        footer={
          <Button variant="secondary" onClick={() => setSwitchModelOpen(false)}>
            Cancel
          </Button>
        }
      >
        {recentModels.length > 0 ? (
          <div className="model-recent">
            <span className="model-recent-label">Recent</span>
            <div className="model-recent-list">
              {recentModels.map((entry) => (
                <button
                  key={entry}
                  type="button"
                  className="model-recent-item"
                  onClick={() => confirmSwitchModel(entry)}
                >
                  {entry}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <Input
          value={switchModelValue}
          onChange={(e) => setSwitchModelValue(e.target.value)}
          label="Model id"
          placeholder="e.g. claude-sonnet-4-5"
        />
      </Dialog>

      <Dialog
        open={confirmDelete}
        onClose={() => {
          if (!deleteBusy) setConfirmDelete(false);
        }}
        title="Delete session"
        onConfirm={() => void confirmDeleteSession()}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={deleteBusy}
              onClick={() => setConfirmDelete(false)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deleteBusy}
              onClick={() => void confirmDeleteSession()}
            >
              Delete
            </Button>
          </>
        }
      >
        <p>{`Delete "${sessionTitle}"? This cannot be undone.`}</p>
      </Dialog>

      <Dialog
        open={pendingSwitch !== null}
        onClose={() => setPendingSwitch(null)}
        title="Switch project?"
        onConfirm={() => {
          const path = pendingSwitch;
          setPendingSwitch(null);
          if (path !== null) void startSession(path, undefined, true);
        }}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPendingSwitch(null)}>
              Stay
            </Button>
            <Button
              onClick={() => {
                const path = pendingSwitch;
                setPendingSwitch(null);
                if (path !== null) void startSession(path, undefined, true);
              }}
            >
              Switch anyway
            </Button>
          </>
        }
      >
        <p>Helion is working in {cwd ? basename(cwd) : 'the current project'}.</p>
        <p>Switching projects will stop this run.</p>
      </Dialog>

      <Dialog
        open={quickSettingsOpen}
        onClose={() => setQuickSettingsOpen(false)}
        title="Quick settings"
        className="quick-settings"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setQuickSettingsOpen(false);
                navigate({ name: 'settings', section: 'general' });
              }}
            >
              Open full settings
            </Button>
            <IconButton label="Close settings" onClick={() => setQuickSettingsOpen(false)}>
              <IconClose size={16} />
            </IconButton>
          </>
        }
      >
        <div className="quick-settings-row">
          <span>Appearance</span>
          <SegmentedControl
            aria-label="Theme"
            options={THEME_OPTIONS}
            value={theme}
            onChange={setThemeSetting}
          />
        </div>
        <div className="quick-settings-row">
          <span>Model</span>
          <span className="quick-settings-value">{model ?? 'Not selected'}</span>
        </div>
        <div className="quick-settings-row">
          <span>Workspace</span>
          <span className="quick-settings-value" title={cwd || undefined}>
            {cwd ? basename(cwd) : 'None'}
          </span>
        </div>
        <div className="quick-settings-row">
          <span>{'\u2318 / Ctrl + Enter sends a message'}</span>
        </div>
      </Dialog>
    </header>
  );
}
