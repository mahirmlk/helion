import { act, cleanup, render, screen } from '@testing-library/react';
import { fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../state/store.js';
import { RunSummary } from './RunSummary.js';

afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({
    running: false,
    runStartedAt: null,
    runEndedAt: null,
    changedFiles: [],
    changeRecords: [],
    turnOutcome: null,
    lastUsage: null,
    lastNotification: null,
    error: null,
    stopRequested: false,
    navigate: vi.fn(),
  });
});

const completedPassed = {
  kind: 'completed',
  reason: 'completed',
  checks: 'passed',
} as const;
const completedNone = { kind: 'completed', reason: 'completed', checks: 'none' } as const;

describe('RunSummary', () => {
  it('renders nothing before any run', () => {
    render(<RunSummary />);
    expect(screen.queryByText('Checks passed')).toBeNull();
  });

  it('renders nothing while the agent is running', () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    expect(screen.queryByText('Checks passed')).toBeNull();
  });

  it('appears with the passed-checks title when the typed outcome completes', async () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    act(() => {
      useAppStore.setState({
        running: false,
        turnOutcome: completedPassed,
        runStartedAt: 1_000_000,
        runEndedAt: 1_042_000,
        changeRecords: [
          { path: 'src/auth.ts', toolCallId: 't1', toolName: 'write' },
          { path: 'src/session.ts', toolCallId: 't2', toolName: 'edit' },
        ],
        lastUsage: {
          inputTokens: 100,
          outputTokens: 2300,
          cacheReadTokens: 0,
          cacheCreationTokens: 0,
          costUsd: 0.01,
          tokenSource: 'provider',
          costSource: 'catalog_estimate',
        },
      });
    });
    expect(await screen.findByText('Checks passed')).toBeDefined();
    expect(
      screen.getByText('2 files changed · provider 2.3k output tokens · 00:42 elapsed'),
    ).toBeDefined();
  });

  it('records a success notification only when checks passed', () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    act(() => {
      useAppStore.setState({
        running: false,
        turnOutcome: completedPassed,
        runStartedAt: 1_000_000,
        runEndedAt: 1_010_000,
        changeRecords: [],
        lastUsage: null,
      });
    });
    expect(useAppStore.getState().lastNotification?.message).toBe('Run complete — checks passed');
  });

  it('says no checks ran when completed without verification, without a success toast', async () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    act(() => {
      useAppStore.setState({
        running: false,
        turnOutcome: completedNone,
        runStartedAt: 1_000_000,
        runEndedAt: 1_005_000,
        changeRecords: [{ path: 'a.ts', toolCallId: 't1', toolName: 'write' }],
      });
    });
    expect(await screen.findByText('Finished · No checks ran')).toBeDefined();
    expect(useAppStore.getState().lastNotification).toBeNull();
  });

  it('hides the Review changes button when no files changed', () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    act(() => {
      useAppStore.setState({ running: false, turnOutcome: completedPassed, changeRecords: [] });
    });
    expect(screen.queryByRole('button', { name: 'Review changes' })).toBeNull();
  });

  it('navigates to the files route from Review changes', async () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    act(() => {
      useAppStore.setState({
        running: false,
        turnOutcome: completedPassed,
        runStartedAt: 1_000_000,
        runEndedAt: 1_005_000,
        changeRecords: [{ path: 'a.ts', toolCallId: 't1', toolName: 'write' }],
      });
    });
    const button = await screen.findByRole('button', { name: 'Review changes' });
    fireEvent.click(button);
    expect(useAppStore.getState().navigate).toHaveBeenCalledWith({ name: 'files' });
  });

  it('resets the summary when a new run starts', async () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    act(() => {
      useAppStore.setState({
        running: false,
        turnOutcome: completedPassed,
        changeRecords: [{ path: 'a.ts', toolCallId: 't1', toolName: 'write' }],
      });
    });
    await screen.findByText('Checks passed');
    act(() => {
      useAppStore.setState({ running: true });
    });
    expect(screen.queryByText('Checks passed')).toBeNull();
  });

  it('does not report success when the run ended with an error', async () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    act(() => {
      useAppStore.setState({
        running: false,
        turnOutcome: { kind: 'error', reason: 'error', message: 'model exploded' },
        error: 'model exploded',
        runStartedAt: 1_000_000,
        runEndedAt: 1_042_000,
        changeRecords: [{ path: 'a.ts', toolCallId: 't1', toolName: 'write' }],
      });
    });
    expect(screen.queryByText('Checks passed')).toBeNull();
    expect(useAppStore.getState().lastNotification).toBeNull();
  });

  it('does not report success when the run was stopped manually', async () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    act(() => {
      useAppStore.setState({
        running: false,
        turnOutcome: { kind: 'aborted', reason: 'aborted' },
        stopRequested: true,
        runStartedAt: 1_000_000,
        runEndedAt: 1_042_000,
        changeRecords: [{ path: 'a.ts', toolCallId: 't1', toolName: 'write' }],
      });
    });
    expect(screen.queryByText('Checks passed')).toBeNull();
    expect(useAppStore.getState().lastNotification).toBeNull();
  });

  it('does not report success for a plan, limit, or failed-check outcome', async () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    act(() => {
      useAppStore.setState({
        running: false,
        turnOutcome: { kind: 'completed', reason: 'completed', checks: 'failed' },
        runStartedAt: 1_000_000,
        runEndedAt: 1_042_000,
        changeRecords: [{ path: 'a.ts', toolCallId: 't1', toolName: 'write' }],
      });
    });
    expect(screen.queryByText('Checks passed')).toBeNull();
    expect(useAppStore.getState().lastNotification).toBeNull();
  });
});
