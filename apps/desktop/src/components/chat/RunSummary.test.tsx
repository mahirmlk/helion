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
    lastUsage: null,
    lastNotification: null,
    error: null,
    stopRequested: false,
    navigate: vi.fn(),
  });
});

describe('RunSummary', () => {
  it('renders nothing before any run', () => {
    render(<RunSummary />);
    expect(screen.queryByText('Run complete')).toBeNull();
  });

  it('renders nothing while the agent is running', () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    expect(screen.queryByText('Run complete')).toBeNull();
  });

  it('appears when the run transitions from running to done', async () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    act(() => {
      useAppStore.setState({
        running: false,
        runStartedAt: 1_000_000,
        runEndedAt: 1_042_000,
        changedFiles: ['src/auth.ts', 'src/session.ts'],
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
    expect(await screen.findByText('Run complete')).toBeDefined();
    expect(
      screen.getByText('2 files changed · provider 2.3k output tokens · 00:42 elapsed'),
    ).toBeDefined();
  });

  it('records a success notification on completion', () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    act(() => {
      useAppStore.setState({
        running: false,
        runStartedAt: 1_000_000,
        runEndedAt: 1_010_000,
        changedFiles: [],
        lastUsage: null,
      });
    });
    expect(useAppStore.getState().lastNotification?.message).toBe('Run complete');
  });

  it('hides the Review changes button when no files changed', () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    act(() => {
      useAppStore.setState({ running: false, changedFiles: [] });
    });
    expect(screen.queryByRole('button', { name: 'Review changes' })).toBeNull();
  });

  it('navigates to the files route from Review changes', async () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    act(() => {
      useAppStore.setState({
        running: false,
        runStartedAt: 1_000_000,
        runEndedAt: 1_005_000,
        changedFiles: ['a.ts'],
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
      useAppStore.setState({ running: false, changedFiles: ['a.ts'] });
    });
    await screen.findByText('Run complete');
    act(() => {
      useAppStore.setState({ running: true });
    });
    expect(screen.queryByText('Run complete')).toBeNull();
  });

  it('does not report success when the run ended with an error', async () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    act(() => {
      useAppStore.setState({
        running: false,
        error: 'model exploded',
        runStartedAt: 1_000_000,
        runEndedAt: 1_042_000,
        changedFiles: ['a.ts'],
      });
    });
    expect(screen.queryByText('Run complete')).toBeNull();
    expect(useAppStore.getState().lastNotification).toBeNull();
  });

  it('does not report success when the run was stopped manually', async () => {
    useAppStore.setState({ running: true });
    render(<RunSummary />);
    act(() => {
      useAppStore.setState({
        running: false,
        stopRequested: true,
        runStartedAt: 1_000_000,
        runEndedAt: 1_042_000,
        changedFiles: ['a.ts'],
      });
    });
    expect(screen.queryByText('Run complete')).toBeNull();
    expect(useAppStore.getState().lastNotification).toBeNull();
  });
});
