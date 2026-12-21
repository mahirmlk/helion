import { formatTokens } from '@helion/ui';
import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import type React from 'react';
import { loadJson, saveJson } from '../../lib/persist.js';
import { getGitBranch, getSandboxStatus } from '../../state/ipc.js';
import type { AgentAction } from '../../state/slices/chat.js';
import { useAppStore } from '../../state/store.js';
import { IconArtifact, IconFiles, IconPanelRight } from '../../ui/icons.js';
import { EmptyState, IconButton } from '../../ui/index.js';
import { FilesView } from '../files/FilesView.js';
import { openCodeFile } from '../files/open.js';

export type UtilityTabId = 'outputs' | 'run' | 'sources' | 'files' | 'diff';

export const UTILITY_TABS: UtilityTabId[] = ['outputs', 'run', 'sources', 'files', 'diff'];

const UTILITY_TAB_LABEL: Record<UtilityTabId, string> = {
  outputs: 'Outputs',
  run: 'Run',
  sources: 'Sources',
  files: 'Files',
  diff: 'Diff',
};

const UTILITY_STORAGE_KEY = 'helion.utility.v1';

type UtilityPersisted = {
  collapsed: boolean;
  tab: UtilityTabId;
};

const UTILITY_DEFAULTS: UtilityPersisted = { collapsed: true, tab: 'outputs' };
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
    collapsed: stored.collapsed !== false,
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

/** Files the run actually read, from recorded read-tool actions (deduped). */
export function deriveReadSources(actions: readonly AgentAction[]): string[] {
  const seen = new Set<string>();
  const sources: string[] = [];
  for (const action of actions) {
    if (!action.toolName.toLowerCase().includes('read') || action.target === null) continue;
    if (!seen.has(action.target)) {
      seen.add(action.target);
      sources.push(action.target);
    }
  }
  return sources;
}

function OutputsTab(): React.ReactElement {
  const changeRecords = useAppStore((s) => s.changeRecords);
  if (changeRecords.length === 0) {
    return (
      <EmptyState
        icon={<IconArtifact size={24} />}
        title="No confirmed outputs yet"
        description="Files Helion actually writes during this run will appear here. Proposed edits do not count."
      />
    );
  }
  return (
    <ul className="utility-output-list" aria-label="Confirmed outputs">
      {changeRecords.map((record) => (
        <li key={record.toolCallId}>
          <button
            type="button"
            className="utility-output-item"
            title={`Open ${record.path}`}
            onClick={() => openCodeFile(record.path)}
          >
            <span>
              {record.path}
              <span className="utility-output-sub">{`${record.toolName} · Confirmed change`}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function SourcesTab(): React.ReactElement {
  const agentActions = useAppStore((s) => s.agentActions);
  const sources = deriveReadSources(agentActions);
  if (sources.length === 0) {
    return (
      <EmptyState
        icon={<IconFiles size={24} />}
        title="No read sources recorded"
        description="Files the run reads during this session will be listed here."
      />
    );
  }
  return (
    <ul className="utility-output-list" aria-label="Sources read this run">
      {sources.map((path) => (
        <li key={path}>
          <button
            type="button"
            className="utility-output-item"
            title={`Open ${path}`}
            onClick={() => openCodeFile(path)}
          >
            <span>{path}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function outcomeLabel(outcome: ReturnType<typeof useAppStore.getState>['turnOutcome']): string {
  if (outcome === null) return 'Idle';
  switch (outcome.kind) {
    case 'completed':
      return outcome.checks === 'passed'
        ? 'Completed · checks passed'
        : outcome.checks === 'failed'
          ? 'Completed · check failed'
          : outcome.checks === 'blocked'
            ? 'Completed · could not verify'
            : 'Completed · no checks ran';
    case 'plan':
      return 'Plan ready';
    case 'aborted':
      return 'Stopped';
    case 'limit':
      return 'Limit reached';
    case 'error':
      return 'Failed';
  }
}

function elapsedLabel(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function RunTab(): React.ReactElement {
  const cwd = useAppStore((s) => s.cwd);
  const [branch, setBranch] = useState<string | null>(null);
  const [allowNetwork, setAllowNetwork] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (cwd.length === 0) {
      setBranch(null);
      return;
    }
    void getGitBranch(cwd)
      .then((value) => {
        if (!cancelled) setBranch(value);
      })
      .catch(() => {
        if (!cancelled) setBranch(null);
      });
    return () => {
      cancelled = true;
    };
  }, [cwd]);

  useEffect(() => {
    let cancelled = false;
    void getSandboxStatus()
      .then((status) => {
        if (!cancelled) setAllowNetwork(status.allowNetwork);
      })
      .catch(() => {
        if (!cancelled) setAllowNetwork(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const running = useAppStore((s) => s.running);
  const error = useAppStore((s) => s.error);
  const turnOutcome = useAppStore((s) => s.turnOutcome);
  const sessionMode = useAppStore((s) => s.sessionMode);
  const model = useAppStore((s) => s.model);
  const runStartedAt = useAppStore((s) => s.runStartedAt);
  const runEndedAt = useAppStore((s) => s.runEndedAt);
  const lastUsage = useAppStore((s) => s.lastUsage);
  const agentActions = useAppStore((s) => s.agentActions);
  const changeRecords = useAppStore((s) => s.changeRecords);

  const status = running ? 'Working' : error !== null ? 'Error' : outcomeLabel(turnOutcome);
  const duration =
    runStartedAt !== null && runEndedAt !== null
      ? elapsedLabel(Math.max(0, runEndedAt - runStartedAt))
      : running && runStartedAt !== null
        ? 'in progress'
        : '—';
  const tokens = lastUsage
    ? `${lastUsage.tokenSource}: in ${formatTokens(lastUsage.inputTokens + lastUsage.cacheReadTokens + lastUsage.cacheCreationTokens)} / out ${formatTokens(lastUsage.outputTokens)}`
    : '—';
  const cost = lastUsage
    ? lastUsage.costSource === 'catalog_estimate'
      ? `~$${lastUsage.costUsd.toFixed(4)} estimate`
      : 'Unavailable'
    : '—';

  const facts: Array<[string, string]> = [
    ['Status', status],
    ['Mode', sessionMode ?? '—'],
    ...(branch !== null ? ([['Branch', branch]] as Array<[string, string]>) : []),
    ['Model', model ?? '—'],
    [
      'Network',
      allowNetwork === null ? '—' : allowNetwork ? 'Allowed by policy' : 'Shell network disabled',
    ],
    ['Started', runStartedAt !== null ? new Date(runStartedAt).toLocaleTimeString() : '—'],
    ['Duration', duration],
    ['Tokens', tokens],
    ['Cost', cost],
    ['Actions', String(agentActions.length)],
    ['Files changed', String(changeRecords.length)],
  ];

  return (
    <div className="utility-facts">
      {facts.map(([label, value]) => (
        <div className="utility-fact" key={label}>
          <span className="utility-fact-label">{label}</span>
          <span className="utility-fact-value">{value}</span>
        </div>
      ))}
    </div>
  );
}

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
            onKeyDown={(event) => {
              const items =
                event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                  '[role="tab"]',
                );
              const index = UTILITY_TABS.indexOf(id);
              const count = UTILITY_TABS.length;
              const next =
                event.key === 'ArrowRight'
                  ? (index + 1) % count
                  : event.key === 'ArrowLeft'
                    ? (index + count - 1) % count
                    : event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? count - 1
                        : -1;
              const target = UTILITY_TABS[next];
              if (!target) return;
              event.preventDefault();
              onTabChange(target);
              items?.[next]?.focus();
            }}
          >
            {UTILITY_TAB_LABEL[id]}
          </button>
        ))}
        <span className="utility-tab-end">
          <IconButton label="Collapse utility panel" onClick={onCollapse}>
            <IconPanelRight size={16} />
          </IconButton>
        </span>
      </div>
      <div className="utility-body" data-testid="utility-body">
        {tab === 'outputs' ? <OutputsTab /> : null}
        {tab === 'run' ? <RunTab /> : null}
        {tab === 'sources' ? <SourcesTab /> : null}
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
      </div>
    </div>
  );
}
