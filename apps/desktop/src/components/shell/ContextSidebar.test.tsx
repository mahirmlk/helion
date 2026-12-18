import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type SessionMetadata,
  deleteSession,
  getGitBranch,
  listSessions,
} from '../../state/ipc.js';
import { startOfDay } from '../../state/slices/workspace.js';
import { useAppStore } from '../../state/store.js';
import { ContextSidebar } from './ContextSidebar.js';

vi.mock('../../state/ipc.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../state/ipc.js')>();
  return {
    ...actual,
    listSessions: vi.fn(async () => []),
    deleteSession: vi.fn(async () => true),
    getGitBranch: vi.fn(async () => null),
  };
});

const listSessionsMock = vi.mocked(listSessions);
const deleteSessionMock = vi.mocked(deleteSession);
const getGitBranchMock = vi.mocked(getGitBranch);

function entry(id: string, updatedAt: number, title?: string): SessionMetadata {
  return {
    id,
    title: title ?? `Session ${id}`,
    model: 'test-model',
    cwd: '/proj',
    createdAt: updatedAt,
    updatedAt,
    summary: null,
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

beforeEach(() => {
  window.localStorage.clear();
  listSessionsMock.mockReset();
  listSessionsMock.mockResolvedValue([]);
  deleteSessionMock.mockReset();
  deleteSessionMock.mockResolvedValue(true);
  getGitBranchMock.mockReset();
  getGitBranchMock.mockResolvedValue(null);
  useAppStore.setState({
    cwd: '/proj',
    sessions: [],
    sessionOverrides: {},
    route: { name: 'chat', sessionId: '' },
  });
});

describe('ContextSidebar', () => {
  it('opens the new session sheet through the overlay system', async () => {
    render(<ContextSidebar />);
    await screen.findByText('No sessions yet.');
    fireEvent.click(screen.getByRole('button', { name: '+ New session' }));
    expect(useAppStore.getState().activeOverlay).toBe('newSession');
  });

  it('renders group headers for pinned, today and yesterday sessions', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const now = new Date(2026, 8, 7, 12, 0, 0).getTime();
    vi.setSystemTime(now);
    listSessionsMock.mockResolvedValue([
      entry('pin', now - 86_400_000),
      entry('today', now - 3_600_000),
      entry('yest', startOfDay(now) - 3_600_000),
    ]);
    useAppStore.setState({ sessionOverrides: { pin: { pinned: true } } });
    render(<ContextSidebar />);
    expect(await screen.findByText('Pinned')).toBeDefined();
    expect(screen.getByText('Today')).toBeDefined();
    expect(screen.getByText('Yesterday')).toBeDefined();
  });

  it('shows an override title over the stored session title', async () => {
    const now = Date.now();
    listSessionsMock.mockResolvedValue([entry('s1', now, 'Stored title')]);
    useAppStore.setState({ sessionOverrides: { s1: { title: 'Renamed by user' } } });
    render(<ContextSidebar />);
    expect(await screen.findByText('Renamed by user')).toBeDefined();
    expect(screen.queryByText('Stored title')).toBeNull();
  });

  it('provides hover actions for pin, rename and archive', async () => {
    listSessionsMock.mockResolvedValue([entry('s1', Date.now())]);
    render(<ContextSidebar />);
    await screen.findByText('Session s1');
    expect(screen.getByLabelText('Pin session')).toBeDefined();
    expect(screen.getByLabelText('Rename session')).toBeDefined();
    expect(screen.getByLabelText('Archive session')).toBeDefined();
  });

  it('shows the no-project empty state when cwd is empty', () => {
    useAppStore.setState({ cwd: '', sessions: [] });
    render(<ContextSidebar />);
    expect(screen.getByText('No project')).toBeDefined();
    expect(screen.getByText('Open a project to see sessions.')).toBeDefined();
  });

  it('shows the no-sessions empty state for a project without sessions', async () => {
    render(<ContextSidebar />);
    expect(await screen.findByText('No sessions yet.')).toBeDefined();
  });

  it('shows a loading skeleton while sessions are being fetched', () => {
    listSessionsMock.mockReturnValue(new Promise(() => undefined));
    render(<ContextSidebar />);
    expect(screen.getByLabelText('Loading sessions')).toBeDefined();
  });

  it('shows an actionable error state with retry when loading fails', async () => {
    listSessionsMock.mockRejectedValueOnce(new Error('sidecar down'));
    render(<ContextSidebar />);
    expect(await screen.findByText('Sessions could not be loaded.')).toBeDefined();
    expect(screen.getByText('sidecar down')).toBeDefined();
    listSessionsMock.mockResolvedValue([entry('s1', Date.now())]);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Session s1')).toBeDefined();
  });

  it('pins a session from the hover action', async () => {
    listSessionsMock.mockResolvedValue([entry('s1', Date.now())]);
    render(<ContextSidebar />);
    await screen.findByText('Session s1');
    fireEvent.click(screen.getByLabelText('Pin session'));
    await waitFor(() => {
      expect(useAppStore.getState().sessionOverrides.s1?.pinned).toBe(true);
    });
  });

  it('archives a session and unarchives it from the archived group', async () => {
    listSessionsMock.mockResolvedValue([entry('s1', Date.now())]);
    render(<ContextSidebar />);
    await screen.findByText('Session s1');
    fireEvent.click(screen.getByLabelText('Archive session'));
    expect(await screen.findByText('Archived')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Unarchive' }));
    await waitFor(() => {
      expect(useAppStore.getState().sessionOverrides.s1?.archived).toBe(false);
    });
    expect(await screen.findByText('Today')).toBeDefined();
  });

  it('deletes a session after confirmation', async () => {
    listSessionsMock.mockResolvedValue([entry('s1', Date.now())]);
    useAppStore.setState({ route: { name: 'chat', sessionId: 's1' } });
    render(<ContextSidebar />);
    await screen.findByText('Session s1');
    fireEvent.contextMenu(screen.getByText('Session s1'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(screen.getByText('Delete "Session s1"? This cannot be undone.')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    listSessionsMock.mockResolvedValue([]);
    await waitFor(() => {
      expect(deleteSessionMock).toHaveBeenCalledWith('/proj', 's1');
    });
    await waitFor(() => {
      expect(useAppStore.getState().route.name).toBe('home');
    });
    expect(await screen.findByText('No sessions yet.')).toBeDefined();
  });

  it('shows the workspace branch under the project name when reported', async () => {
    getGitBranchMock.mockResolvedValue('feat/branch-chip');
    render(<ContextSidebar />);
    expect(await screen.findByText('feat/branch-chip')).toBeDefined();
    expect(getGitBranchMock).toHaveBeenCalledWith('/proj');
  });

  it('filters to the current session only when toggled', async () => {
    const now = Date.now();
    listSessionsMock.mockResolvedValue([entry('s1', now), entry('s2', now)]);
    useAppStore.setState({ id: 's2' });
    render(<ContextSidebar />);
    expect(await screen.findByText('Session s1')).toBeDefined();
    expect(screen.getByText('Session s2')).toBeDefined();

    const toggle = screen.getByRole('button', { name: 'Current session only' });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Session s1')).toBeNull();
    expect(screen.getByText('Session s2')).toBeDefined();
  });
});
