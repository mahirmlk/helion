import { useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { createPortal } from 'react-dom';
import { scrollIntoViewRespectingMotion } from '../../lib/reduced-motion.js';
import { useAppStore } from '../../state/store.js';
import { Input } from '../../ui/index.js';
import { type PaletteItem, flattenGroups, groupItems } from './palette.js';

export type GlobalSearchProps = {
  open: boolean;
};

export type SearchResultGroup = {
  group: string;
  items: PaletteItem[];
};

export function GlobalSearch({ open }: GlobalSearchProps): React.ReactElement | null {
  const messages = useAppStore((s) => s.messages);
  const id = useAppStore((s) => s.id);
  const sessions = useAppStore((s) => s.sessions);
  const overrides = useAppStore((s) => s.sessionOverrides);
  const tabs = useAppStore((s) => s.tabs);
  const openFile = useAppStore((s) => s.openFile);
  const artifacts = useAppStore((s) => s.artifacts);
  const navigate = useAppStore((s) => s.navigate);
  const openTab = useAppStore((s) => s.openTab);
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

  const trimmed = query.trim();
  const lowerQuery = trimmed.toLowerCase();

  const groups = useMemo<SearchResultGroup[]>(() => {
    if (!open || trimmed.length === 0) return [];
    const sessionItems: PaletteItem[] = sessions
      .filter((s) => overrides[s.id]?.archived !== true)
      .filter((s) => (overrides[s.id]?.title ?? s.title).toLowerCase().includes(lowerQuery))
      .slice(0, 8)
      .map((s) => ({
        id: `search-session-${s.id}`,
        group: 'Sessions',
        label: overrides[s.id]?.title ?? s.title,
        run: () => navigate({ name: 'chat', sessionId: s.id }),
      }));
    const messageItems: PaletteItem[] = id
      ? messages
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .filter((m) => m.text.toLowerCase().includes(lowerQuery))
          .slice(-12)
          .map((m) => ({
            id: `search-message-${m.id}`,
            group: 'Messages',
            label: m.text.length > 90 ? `${m.text.slice(0, 89)}…` : m.text,
            run: () => {
              navigate({ name: 'chat', sessionId: id });
              window.setTimeout(() => {
                const target = document.getElementById(`hl-msg-${m.id}`);
                if (target !== null) scrollIntoViewRespectingMotion(target, 'center');
              }, 50);
            },
          }))
      : [];
    const filePaths = tabs.map((t) => t.path);
    if (openFile !== null && !filePaths.includes(openFile.path)) filePaths.unshift(openFile.path);
    const fileItems: PaletteItem[] = filePaths
      .filter((path) => path.toLowerCase().includes(lowerQuery))
      .slice(0, 8)
      .map((path) => ({
        id: `search-file-${path}`,
        group: 'Files',
        label: path,
        run: () => {
          openTab(path);
          navigate({ name: 'files' });
        },
      }));
    const artifactItems: PaletteItem[] = artifacts
      .filter(
        (a) =>
          (a.sessionId === undefined || a.sessionId === id) &&
          a.title.toLowerCase().includes(lowerQuery),
      )
      .slice(0, 8)
      .map((a) => ({
        id: `search-artifact-${a.id}`,
        group: 'Artifacts',
        label: a.title,
        run: () => navigate({ name: 'artifacts' }),
      }));
    return groupItems([...sessionItems, ...fileItems, ...messageItems, ...artifactItems]);
  }, [
    open,
    trimmed,
    lowerQuery,
    sessions,
    overrides,
    messages,
    id,
    tabs,
    openFile,
    artifacts,
    navigate,
    openTab,
  ]);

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
        aria-label="Global search"
        onKeyDown={handleKeyDown}
      >
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search sessions, files, messages, artifacts..."
          aria-label="Search everything"
          className="palette-input"
          autoFocus
        />
        <div className="palette-results" ref={listRef}>
          {trimmed.length === 0 ? (
            <div className="palette-empty">Type to search</div>
          ) : flat.length === 0 ? (
            <div className="palette-empty">No results</div>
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
                      <span className="palette-item-hint">{item.group}</span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
        <div className="palette-footer">
          <span className="palette-footer-label">Esc to close</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
