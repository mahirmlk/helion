import { useRef, useState } from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { IconClose, IconDiff, IconMoreHorizontal, IconPin, IconSplit } from '../../ui/icons.js';
import { ContextMenu, IconButton, Menu, type MenuEntry } from '../../ui/index.js';
import { basename, fullPath } from './format.js';
import './files.css';

type MenuAnchor = { top: number; left: number };

function unavailableLabel(label: string): string {
  return `${label} (unavailable)`;
}

export function EditorTabs(): React.ReactElement | null {
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const diffMode = useAppStore((s) => s.diffMode);
  const splitActive = useAppStore((s) => s.splitActive);
  const diffTotals = useAppStore((s) => s.diffTotals);
  const cwd = useAppStore((s) => s.cwd);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const closeTab = useAppStore((s) => s.closeTab);
  const closeOtherTabs = useAppStore((s) => s.closeOtherTabs);
  const closeAllTabs = useAppStore((s) => s.closeAllTabs);
  const toggleTabPinned = useAppStore((s) => s.toggleTabPinned);
  const moveTab = useAppStore((s) => s.moveTab);
  const setDiffMode = useAppStore((s) => s.setDiffMode);
  const setSplit = useAppStore((s) => s.setSplit);

  const dragIndex = useRef<number | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);

  if (tabs.length === 0) return null;

  const activeIndex = tabs.findIndex((t) => t.id === activeTabId);
  const activeTab = activeIndex >= 0 ? tabs[activeIndex] : null;

  const openTabMenu = (event: React.MouseEvent<HTMLButtonElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect();
    setMenuAnchor({ top: rect.bottom + 4, left: rect.right - 220 });
  };

  const copyActivePath = async (): Promise<void> => {
    if (!activeTab) return;
    try {
      await navigator.clipboard.writeText(fullPath(cwd, activeTab.path));
    } catch {
      return;
    }
  };

  const overflowEntries: MenuEntry[] = [
    activeTab
      ? {
          id: 'pin',
          label: activeTab.pinned ? 'Unpin tab' : 'Pin tab',
          onSelect: () => toggleTabPinned(activeTab.id),
        }
      : { id: 'pin', label: 'Pin tab', disabled: true },
    {
      id: 'close',
      label: 'Close tab',
      disabled: !activeTab || activeTab.pinned,
      onSelect: () => {
        if (activeTab) closeTab(activeTab.id);
      },
    },
    {
      id: 'close-others',
      label: 'Close other tabs',
      disabled: !activeTab,
      onSelect: () => {
        if (activeTab) closeOtherTabs(activeTab.id);
      },
    },
    { id: 'close-all', label: 'Close all tabs', onSelect: () => closeAllTabs() },
    { kind: 'separator' },
    {
      id: 'copy-path',
      label: 'Copy path',
      disabled: !activeTab,
      onSelect: () => {
        void copyActivePath();
      },
    },
    { id: 'open-external', label: unavailableLabel('Open externally'), disabled: true },
    { id: 'reveal', label: unavailableLabel('Reveal in explorer'), disabled: true },
  ];

  const tabMenuEntries = (tabId: string, pinned: boolean): MenuEntry[] => [
    { id: 'pin', label: pinned ? 'Unpin tab' : 'Pin tab', onSelect: () => toggleTabPinned(tabId) },
    { id: 'close', label: 'Close tab', disabled: pinned, onSelect: () => closeTab(tabId) },
    { id: 'close-others', label: 'Close other tabs', onSelect: () => closeOtherTabs(tabId) },
    { id: 'close-all', label: 'Close all tabs', onSelect: () => closeAllTabs() },
  ];

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (activeIndex === -1) return;
    event.preventDefault();
    const delta = event.key === 'ArrowLeft' ? -1 : 1;
    if (event.altKey) {
      const to = Math.min(tabs.length - 1, Math.max(0, activeIndex + delta));
      if (to !== activeIndex) moveTab(activeIndex, to);
      return;
    }
    const next = (activeIndex + delta + tabs.length) % tabs.length;
    setActiveTab(tabs[next]!.id);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <div className="editor-tabs-region">
      <div
        className="tab-bar"
        role="tablist"
        aria-label="Open editor tabs"
        data-testid="editor-tabs"
        onKeyDown={handleKeyDown}
      >
        {tabs.map((tab, index) => (
          <ContextMenu
            key={tab.id}
            entries={tabMenuEntries(tab.id, tab.pinned)}
            aria-label="Tab actions"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab.id === activeTabId}
              tabIndex={tab.id === activeTabId ? 0 : -1}
              className={tab.id === activeTabId ? 'editor-tab editor-tab-active' : 'editor-tab'}
              data-testid={`editor-tab-${index}`}
              draggable
              onDragStart={(e) => {
                dragIndex.current = index;
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                const from = dragIndex.current;
                dragIndex.current = null;
                if (from !== null && from !== index) moveTab(from, index);
              }}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  closeTab(tab.id);
                  return;
                }
              }}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.pinned ? (
                <span className="editor-tab-pin" aria-label="Pinned">
                  <IconPin size={16} />
                </span>
              ) : null}
              <span className="editor-tab-name">{basename(tab.path)}</span>
              <span
                className="editor-tab-close"
                role="button"
                aria-label={`Close ${basename(tab.path)}`}
                aria-disabled={tab.pinned}
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }
                }}
              >
                <IconClose size={16} />
              </span>
            </button>
          </ContextMenu>
        ))}
        <span className="tab-bar-end">
          <IconButton
            label={diffMode ? 'Source' : 'Changes'}
            aria-pressed={diffMode}
            className="tab-bar-action"
            onClick={() => setDiffMode(!diffMode)}
          >
            <IconDiff size={16} />
          </IconButton>
          <IconButton
            label={splitActive ? 'Close split' : 'Split editor'}
            aria-pressed={splitActive}
            className="tab-bar-action"
            onClick={() => setSplit(!splitActive)}
          >
            <IconSplit size={16} />
          </IconButton>
          <IconButton label="Tab actions" aria-haspopup="menu" onClick={openTabMenu}>
            <IconMoreHorizontal size={16} />
          </IconButton>
        </span>
      </div>
      <div className="monaco-shell-toolbar">
        <span className="monaco-shell-path">{activeTab ? activeTab.path : 'no file selected'}</span>
        {diffMode && diffTotals !== null ? (
          <span className="monaco-shell-diffstat" data-testid="diff-stat">
            +{diffTotals.added}{' '}
            <span className="monaco-shell-diffstat-removed">&minus;{diffTotals.removed}</span>
          </span>
        ) : null}
        {activeTab?.pinned ? <span className="editor-tab-pin">Pinned</span> : null}
      </div>
      <Menu
        open={menuAnchor !== null}
        onClose={() => setMenuAnchor(null)}
        entries={overflowEntries}
        aria-label="Editor tab actions"
        style={
          menuAnchor
            ? { position: 'fixed', top: menuAnchor.top, left: Math.max(0, menuAnchor.left) }
            : undefined
        }
      />
    </div>
  );
}
