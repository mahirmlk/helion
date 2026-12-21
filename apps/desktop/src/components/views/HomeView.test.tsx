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
  startSessionMock.mockClear();
  useAppStore.setState({
    cwd: '',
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

  it('renders the no-session empty state when there is no recent work', () => {
    useAppStore.setState({ cwd: '/proj', sessions: [] });
    render(<HomeView />);
    expect(screen.getByText('Ready when you are.')).toBeDefined();
    expect(screen.getByText('Start a new session or continue recent work.')).toBeDefined();
    expect(screen.getByRole('button', { name: 'New session' })).toBeDefined();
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
