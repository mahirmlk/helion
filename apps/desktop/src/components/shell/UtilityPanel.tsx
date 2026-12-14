import { Suspense, lazy, useCallback, useState } from 'react';
import type React from 'react';
import { loadJson, saveJson } from '../../lib/persist.js';
import { IconPanelRight } from '../../ui/icons.js';
import { EmptyState, IconButton } from '../../ui/index.js';
import { FilesView } from '../files/FilesView.js';
import { TerminalPanel } from '../terminal/TerminalPanel.js';

export type UtilityTabId = 'files' | 'preview' | 'diff' | 'terminal' | 'inspector';

export const UTILITY_TABS: UtilityTabId[] = ['files', 'preview', 'diff', 'terminal', 'inspector'];

const UTILITY_STORAGE_KEY = 'helion.utility.v1';

export const UTILITY_DEFAULT_PCT = 32;
export const UTILITY_MIN_PCT = 22;
export const UTILITY_MAX_PCT = 55;

type UtilityPersisted = {
  collapsed: boolean;
  tab: UtilityTabId;
};

const UTILITY_DEFAULTS: UtilityPersisted = { collapsed: false, tab: 'files' };
const DiffView = lazy(async () => {
  const module = await import('../files/DiffView.js');
  return { default: module.DiffView };
});

function isUtilityTab(value: unknown): value is UtilityTabId {
  return typeof value === 'string' && (UTILITY_TABS as string[]).includes(value);
}

function loadPersisted(): UtilityPersisted {
  const stored = loadJson<Partial<UtilityPersisted>>(UTILITY_STORAGE_KEY, UTILITY_DEFAULTS);
  return {
    collapsed: stored.collapsed === true,
    tab: isUtilityTab(stored.tab) ? stored.tab : UTILITY_DEFAULTS.tab,
  };
}

export type UtilityPanelState = {
  collapsed: boolean;
  tab: UtilityTabId;
  setTab(tab: UtilityTabId): void;
  toggle(): void;
  setCollapsed(collapsed: boolean): void;
};

export function useUtilityPanelState(): UtilityPanelState {
  const [state, setState] = useState<UtilityPersisted>(loadPersisted);

  const update = useCallback((patch: Partial<UtilityPersisted>): void => {
    setState((prev) => {
      const next = { ...prev, ...patch };
      saveJson(UTILITY_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const setTab = useCallback(
    (tab: UtilityTabId): void => {
      update({ tab });
    },
    [update],
  );

  const toggle = useCallback((): void => {
    update({ collapsed: !state.collapsed });
  }, [state.collapsed, update]);

  const setCollapsed = useCallback(
    (collapsed: boolean): void => {
      update({ collapsed });
    },
    [update],
  );

  return { collapsed: state.collapsed, tab: state.tab, setTab, toggle, setCollapsed };
}

export type UtilityPanelProps = {
  tab: UtilityTabId;
  onTabChange: (tab: UtilityTabId) => void;
  onCollapse: () => void;
};

export function UtilityPanel({
  tab,
  onTabChange,
  onCollapse,
}: UtilityPanelProps): React.ReactElement {
  return (
    <div className="utility-panel" data-testid="utility-panel">
      <div className="utility-tab-bar" role="tablist" aria-label="Utility panel">
        {UTILITY_TABS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={id === tab}
            tabIndex={id === tab ? 0 : -1}
            className={id === tab ? 'utility-tab utility-tab-active' : 'utility-tab'}
            data-testid={`utility-tab-${id}`}
            onClick={() => onTabChange(id)}
          >
            {id === 'files'
              ? 'Files'
              : id === 'preview'
                ? 'Preview'
                : id === 'diff'
                  ? 'Diff'
                  : id === 'terminal'
                    ? 'Terminal'
                    : 'Inspector'}
          </button>
        ))}
        <span className="utility-tab-end">
          <IconButton label="Collapse utility panel" onClick={onCollapse}>
            <IconPanelRight size={16} />
          </IconButton>
        </span>
      </div>
      <div className="utility-body" data-testid="utility-body">
        {tab === 'files' ? <FilesView /> : null}
        {tab === 'diff' ? (
          <Suspense
            fallback={
              <div className="workspace-loading" role="status">
                Loading diff…
              </div>
            }
          >
            <DiffView />
          </Suspense>
        ) : null}
        {tab === 'terminal' ? <TerminalPanel /> : null}
        {tab === 'preview' ? (
          <EmptyState
            title="Preview is not yet available"
            description="Live file and run previews need sidecar support that has not landed yet."
          />
        ) : null}
        {tab === 'inspector' ? (
          <EmptyState
            title="Inspector is not yet available"
            description="The context stack inspector arrives with a later update."
          />
        ) : null}
      </div>
    </div>
  );
}
