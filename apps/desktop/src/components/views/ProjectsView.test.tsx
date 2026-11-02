import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listSessions, startSession as startSessionIpc } from '../../state/ipc.js';
import { useAppStore } from '../../state/store.js';
import type { SidebarProject } from '../../state/types.js';
import { ProjectsView } from './ProjectsView.js';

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
    stopSession: vi.fn(async () => undefined),
    subscribeToAgentEvents: vi.fn(async () => () => undefined),
    subscribeToFileChanges: vi.fn(async () => () => undefined),
    listSessions: vi.fn(async () => []),
  };
});

const startSessionMock = vi.mocked(startSessionIpc);

function project(overrides: Partial<SidebarProject>): SidebarProject {
  return {
    path: '/work/helion',
    name: 'helion',
    sessionCount: 2,
    lastOpenedAt: Date.now() - 5 * 60_000,
    ...overrides,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  startSessionMock.mockClear();
  vi.mocked(listSessions).mockClear();
  useAppStore.setState({
    cwd: '',
    running: false,
    projects: [],
    route: { name: 'projects' },
  });
});

afterEach(() => cleanup());

describe('ProjectsView', () => {
  it('renders the empty state when no projects exist', () => {
    render(<ProjectsView />);
    expect(screen.getByText('Projects')).toBeDefined();
    expect(screen.getByText('No projects yet')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Open project' })).toBeDefined();
  });

  it('lists projects with path, session count, and recency', () => {
    useAppStore.setState({
      projects: [project({ path: '/work/helion', name: 'helion' })],
    });
    render(<ProjectsView />);
    expect(screen.getByText('helion')).toBeDefined();
    expect(screen.getByText('/work/helion')).toBeDefined();
    expect(screen.getByText('2 sessions \u00b7 5m ago')).toBeDefined();
  });

  it('marks the current project', () => {
    useAppStore.setState({
      cwd: '/work/helion',
      projects: [project({ path: '/work/helion' }), project({ path: '/other/app', name: 'app' })],
    });
    render(<ProjectsView />);
    expect(screen.getByText('Current')).toBeDefined();
  });

  it('filters projects by name and path', () => {
    useAppStore.setState({
      projects: [
        project({ path: '/work/helion', name: 'helion' }),
        project({ path: '/other/app', name: 'app' }),
      ],
    });
    render(<ProjectsView />);
    fireEvent.change(screen.getByLabelText('Search projects'), { target: { value: 'app' } });
    expect(screen.getByText('app')).toBeDefined();
    expect(screen.queryByText('helion')).toBeNull();

    fireEvent.change(screen.getByLabelText('Search projects'), { target: { value: 'zzz' } });
    expect(screen.getByText('No projects match "zzz".')).toBeDefined();
  });

  it('opens a project from its row and navigates to the new session', async () => {
    useAppStore.setState({ projects: [project({ path: '/work/helion', name: 'helion' })] });
    render(<ProjectsView />);
    fireEvent.click(screen.getByTitle('/work/helion'));
    await waitFor(() => {
      expect(useAppStore.getState().route).toEqual({ name: 'chat', sessionId: 's-new' });
    });
    expect(startSessionMock).toHaveBeenCalledWith({ cwd: '/work/helion' });
  });

  it('removes a project from the overflow menu', () => {
    useAppStore.setState({
      projects: [project({ path: '/work/helion', name: 'helion' })],
    });
    render(<ProjectsView />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for helion' }));
    fireEvent.click(screen.getByText('Remove from list'));
    expect(useAppStore.getState().projects).toEqual([]);
    expect(screen.getByText('No projects yet')).toBeDefined();
  });

  it('copies the project path from the overflow menu', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    useAppStore.setState({ projects: [project({ path: '/work/helion', name: 'helion' })] });
    render(<ProjectsView />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for helion' }));
    fireEvent.click(screen.getByText('Copy path'));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('/work/helion');
    });
  });

  it('asks before switching projects while the agent is running', async () => {
    useAppStore.setState({
      cwd: '/work/helion',
      running: true,
      projects: [project({ path: '/work/helion' }), project({ path: '/other/app', name: 'app' })],
    });
    render(<ProjectsView />);
    fireEvent.click(screen.getByTitle('/other/app'));
    expect(screen.getByText('Switch project?')).toBeDefined();
    expect(startSessionMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Switch anyway' }));
    await waitFor(() => {
      expect(useAppStore.getState().route).toEqual({ name: 'chat', sessionId: 's-new' });
    });
  });

  it('stays in the current project when the switch is cancelled', () => {
    useAppStore.setState({
      cwd: '/work/helion',
      running: true,
      projects: [project({ path: '/work/helion' }), project({ path: '/other/app', name: 'app' })],
    });
    render(<ProjectsView />);
    fireEvent.click(screen.getByTitle('/other/app'));
    fireEvent.click(screen.getByRole('button', { name: 'Stay' }));
    expect(screen.queryByText('Switch project?')).toBeNull();
    expect(startSessionMock).not.toHaveBeenCalled();
  });
});
