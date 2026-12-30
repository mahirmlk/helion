import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startSession as startSessionIpc } from '../../state/ipc.js';
import { useAppStore } from '../../state/store.js';
import { HomeView, outcomeLabel } from './HomeView.js';

vi.mock('../../state/ipc.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../state/ipc.js')>();
  return {
    ...actual,
    startSession: vi.fn(async () => ({
      id: 's-new',
      model: 'test-model',
      cwd: '/work/helion',
      startedAt: 0,
    })),
    subscribeToAgentEvents: vi.fn(async () => () => undefined),
    subscribeToFileChanges: vi.fn(async () => () => undefined),
    listSessions: vi.fn(async () => []),
  };
});

const startSessionMock = vi.mocked(startSessionIpc);

afterEach(() => cleanup());

beforeEach(() => {
  window.localStorage.clear();
  startSessionMock.mockClear();
  useAppStore.setState({
    cwd: '',
    draft: '',
    startingSession: false,
    projects: [],
    sessions: [],
    sessionOverrides: {},
    changedFiles: [],
  });
});

describe('outcomeLabel (persisted last-turn outcome)', () => {
  it('labels recorded outcomes and stays silent when unrecorded', () => {
    expect(outcomeLabel({ lastOutcome: 'completed', lastChecks: 'passed' })).toBe(
      'Completed · checks passed',
    );
    expect(outcomeLabel({ lastOutcome: 'completed', lastChecks: 'failed' })).toBe(
      'Completed · checks failed',
    );
    expect(outcomeLabel({ lastOutcome: 'completed', lastChecks: 'none' })).toBe('Completed');
    expect(outcomeLabel({ lastOutcome: 'aborted', lastChecks: 'none' })).toBe('Stopped');
    expect(outcomeLabel({ lastOutcome: 'error', lastChecks: 'none' })).toBe('Error');
    expect(outcomeLabel({ lastOutcome: null, lastChecks: null })).toBeNull();
    expect(outcomeLabel({})).toBeNull();
  });

  it('shows the recorded outcome on recent-work rows only', () => {
    useAppStore.setState({
      cwd: '/work/helion',
      sessions: [
        {
          id: 's-done',
          title: 'Outcome session',
          model: 'm',
          createdAt: 1,
          updatedAt: Date.now(),
          lastOutcome: 'completed',
          lastChecks: 'passed',
        },
        {
          id: 's-legacy',
          title: 'Legacy session',
          model: 'm',
          createdAt: 1,
          updatedAt: Date.now() - 1000,
        },
      ],
    });
    render(<HomeView />);
    expect(screen.getByText('Completed · checks passed')).toBeDefined();
    expect(screen.queryByText('Completed')).toBeNull();
  });
});

describe('HomeView', () => {
  it('carries a draft and plan choice into the selected folder without sending', async () => {
    useAppStore.setState({
      projects: [{ path: '/demo', name: 'Demo', sessionCount: 2, lastOpenedAt: 1 }],
    });
    render(<HomeView />);
    fireEvent.click(screen.getByRole('button', { name: 'Explore the code' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Plan' }));
    fireEvent.click(screen.getByTitle('/demo'));
    await waitFor(() =>
      expect(startSessionMock).toHaveBeenCalledWith({ cwd: '/demo', plan: true }),
    );
    expect(useAppStore.getState().draft).toContain('entry points');
    expect(useAppStore.getState().messages).toEqual([]);
  });

  it('saves, reuses and removes a prompt without replacing a draft', () => {
    useAppStore.setState({ draft: 'Write tests' });
    const view = render(<HomeView />);
    fireEvent.click(screen.getByRole('button', { name: 'Save prompt' }));
    view.unmount();
    useAppStore.setState({ draft: 'Review the changes' });
    render(<HomeView />);
    fireEvent.click(screen.getByRole('button', { name: 'Saved prompts (1)' }));
    fireEvent.click(screen.getByText('Write tests'));
    expect(useAppStore.getState().draft).toBe('Review the changes\nWrite tests');
    fireEvent.click(screen.getByRole('button', { name: 'Saved prompts (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove saved prompt' }));
    expect(screen.queryByText('Write tests')).toBeNull();
  });
  it('renders the no-project empty state with an actionable next step', () => {
    render(<HomeView />);
    expect(screen.getByRole('heading', { name: 'Welcome to Helion' })).toBeDefined();
    expect(screen.getByText('Open a project to start working with your code.')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Open project' })).toBeDefined();
  });

  it('opens setup before a project is selected', () => {
    render(<HomeView />);
    fireEvent.click(screen.getByRole('button', { name: 'Guided setup' }));
    expect(useAppStore.getState().activeOverlay).toBe('onboarding');
  });

  it('offers recent projects when no workspace is open', () => {
    useAppStore.setState({
      projects: [
        {
          path: '/work/helion',
          name: 'helion',
          sessionCount: 3,
          lastOpenedAt: Date.now() - 60_000,
        },
      ],
    });
    render(<HomeView />);
    expect(screen.getByText('Recent projects')).toBeDefined();
    expect(screen.getByRole('button', { name: /helion/ })).toBeDefined();
  });

  it('opens a recent project from the no-workspace home', async () => {
    useAppStore.setState({
      projects: [
        {
          path: '/work/helion',
          name: 'helion',
          sessionCount: 3,
          lastOpenedAt: Date.now() - 60_000,
        },
      ],
    });
    render(<HomeView />);
    fireEvent.click(screen.getByRole('button', { name: /helion/ }));
    await waitFor(() => {
      expect(useAppStore.getState().route).toEqual({ name: 'chat', sessionId: 's-new' });
    });
    expect(startSessionMock).toHaveBeenCalledWith({ cwd: '/work/helion' });
  });

  it('renders the composer as the primary focus when a project is open', () => {
    useAppStore.setState({ cwd: '/proj' });
    render(<HomeView />);
    expect(screen.getByText('What are we building?')).toBeDefined();
    expect(screen.getByLabelText('Message Helion')).toBeDefined();
    expect(screen.getByRole('button', { name: 'New session on proj' })).toBeDefined();
  });

  it('inserts sample prompts as editable draft text without sending', () => {
    useAppStore.setState({ cwd: '/proj', draft: '' });
    render(<HomeView />);
    fireEvent.click(screen.getByRole('button', { name: 'Try a sample edit' }));
    expect(useAppStore.getState().draft).toContain('focused edit');
    fireEvent.click(screen.getByRole('button', { name: 'Review a plan' }));
    expect(useAppStore.getState().draft).toContain('step by step');
  });

  it('keeps one new-session action without an empty history list', async () => {
    useAppStore.setState({ cwd: '/proj', sessions: [] });
    render(<HomeView />);
    expect(screen.queryByText('Recent work')).toBeNull();
    expect(screen.getAllByRole('button', { name: /New session/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'New session on proj' }));
    await waitFor(() => expect(startSessionMock).toHaveBeenCalledWith({ cwd: '/proj' }));
  });

  it('lists recent work when sessions exist', () => {
    const now = Date.now();
    useAppStore.setState({
      cwd: '/proj',
      sessions: [
        { id: 's1', title: 'Fix streaming bug', model: 'm', createdAt: now, updatedAt: now },
      ],
      sessionOverrides: {},
    });
    render(<HomeView />);
    expect(screen.getByText('Recent work')).toBeDefined();
    expect(screen.getByText('Fix streaming bug')).toBeDefined();
  });

  it('offers Continue session for the most recent session and navigates to it', () => {
    const now = Date.now();
    useAppStore.setState({
      cwd: '/proj',
      sessions: [
        { id: 's1', title: 'Fix streaming bug', model: 'm', createdAt: now, updatedAt: now },
      ],
      sessionOverrides: {},
      route: { name: 'home' },
    });
    render(<HomeView />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue session' }));
    expect(useAppStore.getState().route).toEqual({ name: 'chat', sessionId: 's1' });
  });

  it('opens the clicked recent session', () => {
    const now = Date.now();
    useAppStore.setState({
      cwd: '/proj',
      sessions: [
        { id: 's1', title: 'Fix streaming bug', model: 'm', createdAt: now, updatedAt: now },
      ],
      sessionOverrides: {},
      route: { name: 'home' },
    });
    render(<HomeView />);
    fireEvent.click(screen.getByRole('button', { name: /Fix streaming bug/ }));
    expect(useAppStore.getState().route).toEqual({ name: 'chat', sessionId: 's1' });
  });
});
