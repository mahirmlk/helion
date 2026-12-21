import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../state/store.js';
import { UtilityPanel, deriveReadSources, useUtilityPanelState } from './UtilityPanel.js';

const getGitBranchMock = vi.fn(async (_cwd: string): Promise<string | null> => null);
const getSandboxStatusMock = vi.fn(async () => ({
  backend: 'WindowsAppContainer' as const,
  shellAllowed: true,
  backendName: 'AppContainer + Job Object',
  guarantee: 'workspace-scoped',
  allowNetwork: false,
  policyPath: '',
  policyLoaded: true,
}));

vi.mock('../../state/ipc.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../state/ipc.js')>();
  return {
    ...original,
    getGitBranch: (cwd: string) => getGitBranchMock(cwd),
    getSandboxStatus: () => getSandboxStatusMock(),
  };
});

afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({
    cwd: '',
    changedFiles: [],
    changeRecords: [],
    agentActions: [],
    running: false,
    error: null,
    turnOutcome: null,
    sessionMode: null,
    model: null,
    runStartedAt: null,
    runEndedAt: null,
    lastUsage: null,
  });
  window.localStorage.clear();
});

function Harness(): React.ReactElement {
  const state = useUtilityPanelState();
  return (
    <div>
      <button type="button" onClick={() => state.toggle()} data-testid="toggle">
        {state.collapsed ? 'collapsed' : 'open'}
      </button>
      <button type="button" onClick={() => state.setTab('diff')} data-testid="set-diff">
        set diff
      </button>
      <span data-testid="current-tab">{state.tab}</span>
    </div>
  );
}

describe('useUtilityPanelState', () => {
  it('starts collapsed on the outputs tab', () => {
    render(<Harness />);
    expect(screen.getByTestId('toggle').textContent).toBe('collapsed');
    expect(screen.getByTestId('current-tab').textContent).toBe('outputs');
  });

  it('persists collapsed state and tab across remounts', () => {
    const { unmount } = render(<Harness />);
    fireEvent.click(screen.getByTestId('toggle'));
    fireEvent.click(screen.getByTestId('set-diff'));
    unmount();
    render(<Harness />);
    expect(screen.getByTestId('toggle').textContent).toBe('open');
    expect(screen.getByTestId('current-tab').textContent).toBe('diff');
    const stored: unknown = JSON.parse(window.localStorage.getItem('helion.utility.v1')!);
    expect(stored).toEqual({ collapsed: false, tab: 'diff' });
  });

  it('ignores invalid persisted tab values (including removed tabs)', () => {
    window.localStorage.setItem(
      'helion.utility.v1',
      JSON.stringify({ collapsed: false, tab: 'terminal' }),
    );
    render(<Harness />);
    expect(screen.getByTestId('current-tab').textContent).toBe('outputs');
  });
});

describe('UtilityPanel tray', () => {
  it('renders the outputs/run/sources/files/diff tabs', () => {
    render(<UtilityPanel tab="outputs" onTabChange={() => {}} onCollapse={() => {}} />);
    for (const id of ['outputs', 'run', 'sources', 'files', 'diff']) {
      expect(screen.getByTestId(`utility-tab-${id}`)).toBeDefined();
    }
    expect(screen.queryByTestId('utility-tab-terminal')).toBeNull();
    expect(screen.queryByTestId('utility-tab-preview')).toBeNull();
    expect(screen.queryByTestId('utility-tab-inspector')).toBeNull();
  });

  it('moves focus and selection between inspector tabs with the keyboard', () => {
    const select = vi.fn();
    render(<UtilityPanel tab="outputs" onTabChange={select} onCollapse={() => {}} />);
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Outputs' }), { key: 'ArrowLeft' });
    expect(select).toHaveBeenCalledWith('diff');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Diff' }));
  });

  it('lists confirmed outputs and opens the file on click', () => {
    useAppStore.setState({
      changeRecords: [{ path: 'src/a.ts', toolCallId: 'tc-1', toolName: 'write_file' }],
    });
    render(<UtilityPanel tab="outputs" onTabChange={() => {}} onCollapse={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /src\/a\.ts/ }));
    expect(useAppStore.getState().route.name).toBe('files');
    expect(useAppStore.getState().activeTabId).toBe('src/a.ts');
  });

  it('states plainly when there are no confirmed outputs yet', () => {
    render(<UtilityPanel tab="outputs" onTabChange={() => {}} onCollapse={() => {}} />);
    expect(screen.getByText('No confirmed outputs yet')).toBeDefined();
    expect(screen.getByText(/Proposed edits do not count/)).toBeDefined();
  });

  it('shows run facts with token provenance and cost source', async () => {
    useAppStore.setState({
      model: 'test-model',
      sessionMode: 'build',
      runStartedAt: 1_000,
      runEndedAt: 66_000,
      turnOutcome: { kind: 'completed', reason: 'end_turn', checks: 'passed' },
      lastUsage: {
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 10,
        cacheCreationTokens: 0,
        costUsd: 0.0012,
        tokenSource: 'provider',
        costSource: 'catalog_estimate',
      },
      agentActions: [
        {
          id: 'a1',
          toolName: 'read_file',
          label: 'Read src/x.ts',
          target: 'src/x.ts',
          status: 'done',
        },
      ],
      changeRecords: [{ path: 'src/x.ts', toolCallId: 'tc-9', toolName: 'edit_file' }],
    });
    render(<UtilityPanel tab="run" onTabChange={() => {}} onCollapse={() => {}} />);
    expect(screen.getByText(/Completed · checks passed/)).toBeDefined();
    expect(screen.getByText('test-model')).toBeDefined();
    expect(screen.getByText(/provider: in 110 \/ out 50/)).toBeDefined();
    expect(screen.getByText(/~\$0\.0012 estimate/)).toBeDefined();
    expect(screen.getByText('01:05')).toBeDefined();
    expect(await screen.findByText('Shell network disabled')).toBeDefined();
  });

  it('shows the workspace branch in run facts when reported', async () => {
    getGitBranchMock.mockResolvedValue('feat/run-facts');
    useAppStore.setState({ cwd: '/proj' });
    render(<UtilityPanel tab="run" onTabChange={() => {}} onCollapse={() => {}} />);
    expect(await screen.findByText('feat/run-facts')).toBeDefined();
  });

  it('distinguishes missing cost from zero', () => {
    useAppStore.setState({
      lastUsage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        costUsd: 0,
        tokenSource: 'estimated',
        costSource: 'unavailable',
      },
    });
    render(<UtilityPanel tab="run" onTabChange={() => {}} onCollapse={() => {}} />);
    expect(screen.getByText('Unavailable')).toBeDefined();
  });

  it('derives read sources from read actions, deduped', () => {
    const sources = deriveReadSources([
      { id: '1', toolName: 'read_file', label: 'Read a.ts', target: 'a.ts', status: 'done' },
      { id: '2', toolName: 'read_file', label: 'Read a.ts', target: 'a.ts', status: 'done' },
      { id: '3', toolName: 'write_file', label: 'Write b.ts', target: 'b.ts', status: 'done' },
      { id: '4', toolName: 'bash', label: 'Run ls', target: null, status: 'done' },
    ]);
    expect(sources).toEqual(['a.ts']);
  });

  it('renders FilesView on the files tab', () => {
    render(<UtilityPanel tab="files" onTabChange={() => {}} onCollapse={() => {}} />);
    expect(screen.getByText('No workspace yet')).toBeDefined();
  });

  it('forwards tab selection and collapse to the callbacks', () => {
    const onTabChange = vi.fn();
    const onCollapse = vi.fn();
    render(<UtilityPanel tab="files" onTabChange={onTabChange} onCollapse={onCollapse} />);
    fireEvent.click(screen.getByTestId('utility-tab-diff'));
    expect(onTabChange).toHaveBeenCalledWith('diff');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse utility panel' }));
    expect(onCollapse).toHaveBeenCalled();
  });
});
