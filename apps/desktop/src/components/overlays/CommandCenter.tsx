import { useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { createPortal } from 'react-dom';
import { pickProjectFolder } from '../../lib/project-dialog.js';
import { SETTINGS_SECTIONS } from '../../state/slices/navigation.js';
import { useAppStore } from '../../state/store.js';
import {
  getThemeSetting,
  resolveTheme,
  setThemeSetting,
  systemPrefersDark,
} from '../../state/theme.js';
import { Input, Shortcut } from '../../ui/index.js';
import { type PaletteItem, flattenGroups, groupItems, matchItems } from './palette.js';

export type CommandCenterProps = {
  open: boolean;
};

export function CommandCenter({ open }: CommandCenterProps): React.ReactElement | null {
  const navigate = useAppStore((s) => s.navigate);
  const sessions = useAppStore((s) => s.sessions);
  const overrides = useAppStore((s) => s.sessionOverrides);
  const projects = useAppStore((s) => s.projects);
  const model = useAppStore((s) => s.model);
  const tabs = useAppStore((s) => s.tabs);
  const openFile = useAppStore((s) => s.openFile);
  const startSession = useAppStore((s) => s.startSession);
  const openTab = useAppStore((s) => s.openTab);
  const openOverlay = useAppStore((s) => s.openOverlay);
  const closeOverlay = useAppStore((s) => s.closeOverlay);

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    if (!open) return [];
    const commands: PaletteItem[] = [
      {
        id: 'cmd-new-session',
        group: 'Commands',
        label: 'New session',
        hint: 'Ctrl+N',
        run: () => openOverlay('newSession'),
      },
      {
        id: 'cmd-open-project',
        group: 'Commands',
        label: 'Open project…',
        run: () => {
          void pickProjectFolder().then((path) => {
            if (path !== null) void startSession(path);
          });
        },
      },
      {
        id: 'cmd-toggle-theme',
        group: 'Commands',
        label: 'Toggle theme',
        run: () => {
          const current = resolveTheme(getThemeSetting(), systemPrefersDark());
          setThemeSetting(current === 'dark' ? 'light' : 'dark');
        },
      },
      {
        id: 'cmd-home',
        group: 'Commands',
        label: 'Go home',
        run: () => navigate({ name: 'home' }),
      },
      {
        id: 'cmd-files',
        group: 'Commands',
        label: 'Open files',
        run: () => navigate({ name: 'files' }),
      },
      {
        id: 'cmd-activity',
        group: 'Commands',
        label: 'Open activity',
        run: () => navigate({ name: 'activity' }),
      },
      {
        id: 'cmd-artifacts',
        group: 'Commands',
        label: 'Open artifacts',
        run: () => navigate({ name: 'artifacts' }),
      },
      {
        id: 'cmd-tasks',
        group: 'Commands',
        label: 'Open tasks',
        run: () => navigate({ name: 'tasks' }),
      },
      {
        id: 'cmd-switch-model',
        group: 'Models',
        label: model !== null ? `Switch model (current: ${model})` : 'Switch model',
        run: () => navigate({ name: 'settings', section: 'models' }),
      },
    ];
    for (const section of SETTINGS_SECTIONS) {
      commands.push({
        id: `cmd-settings-${section}`,
        group: 'Settings',
        label: `Open settings: ${section}`,
        hint: section === 'general' ? 'Ctrl+,' : undefined,
        run: () => navigate({ name: 'settings', section }),
      });
    }
    const sessionItems: PaletteItem[] = sessions
      .filter((s) => overrides[s.id]?.archived !== true)
      .slice(0, 12)
      .map((s) => ({
        id: `session-${s.id}`,
        group: 'Sessions',
        label: overrides[s.id]?.title ?? s.title,
        run: () => navigate({ name: 'chat', sessionId: s.id }),
      }));
    const projectItems: PaletteItem[] = projects.slice(0, 8).map((p) => ({
      id: `project-${p.path}`,
      group: 'Projects',
      label: `Switch to ${p.name}`,
      run: () => void startSession(p.path),
    }));
    const filePaths = [...tabs.map((t) => t.path)];
    if (openFile !== null && !filePaths.includes(openFile.path)) filePaths.unshift(openFile.path);
    const fileItems: PaletteItem[] = filePaths.slice(0, 8).map((path) => ({
      id: `file-${path}`,
      group: 'Files',
      label: path,
      run: () => {
        openTab(path);
        navigate({ name: 'files' });
      },
    }));
    return [...commands, ...sessionItems, ...projectItems, ...fileItems];
  }, [
    open,
    sessions,
    overrides,
    projects,
    model,
    tabs,
    openFile,
    navigate,
    startSession,
    openTab,
    openOverlay,
  ]);

  const groups = useMemo(() => groupItems(matchItems(items, query)), [items, query]);
  const flat = useMemo(() => flattenGroups(groups), [groups]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `query` is an intentional re-run trigger — the highlighted entry resets to the first match when the query changes. It is not read in the body, but dropping it would leave a stale selection.
  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `groups` is an intentional re-run trigger — the active entry is scrolled into view again when the result list changes. It is not read in the body, but dropping it would stop the scroll.
  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLElement>(
      `[data-palette-index="${activeIndex}"]`,
    );
    if (active !== null && typeof active?.scrollIntoView === 'function') {
      active.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, groups]);

  const runItem = (item: PaletteItem): void => {
    closeOverlay();
    item.run();
  };

  if (!open) return null;

  const handleKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeOverlay();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((current) => (flat.length === 0 ? 0 : (current + 1) % flat.length));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((current) =>
        flat.length === 0 ? 0 : (current - 1 + flat.length) % flat.length,
      );
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const item = flat[activeIndex];
      if (item) runItem(item);
    }
  };

  let flatPosition = -1;

  return createPortal(
    <div
      className="palette-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeOverlay();
      }}
    >
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command Center"
        onKeyDown={handleKeyDown}
      >
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search Helion..."
          aria-label="Search Helion"
          className="palette-input"
          autoFocus
        />
        <div className="palette-results" ref={listRef}>
          {flat.length === 0 ? (
            <div className="palette-empty">No matches</div>
          ) : (
            groups.map((group) => (
              <div key={group.group} className="palette-group">
                <div className="palette-group-label">{group.group}</div>
                {group.items.map((item) => {
                  flatPosition += 1;
                  const index = flatPosition;
                  const active = index === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-palette-index={index}
                      className={active ? 'palette-item palette-item-active' : 'palette-item'}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => runItem(item)}
                    >
                      <span className="palette-item-label">{item.label}</span>
                      {item.hint !== undefined ? (
                        <span className="palette-item-hint">
                          <Shortcut keys={item.hint.split('+')} />
                        </span>
                      ) : (
                        <span className="palette-item-hint">{item.group}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
        <div className="palette-footer">
          <Shortcut keys={['↑', '↓']} /> <span className="palette-footer-label">navigate</span>
          <Shortcut keys={['↵']} /> <span className="palette-footer-label">select</span>
          <Shortcut keys={['Esc']} /> <span className="palette-footer-label">close</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
