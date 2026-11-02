import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../store.js';
import type { SidebarProject } from '../types.js';
import { type SessionEntry, deriveAgentStatus, groupSessions, startOfDay } from './workspace.js';

function entry(id: string, updatedAt: number): SessionEntry {
  return { id, title: `Session ${id}`, model: 'm', createdAt: updatedAt, updatedAt };
}

function project(path: string): SidebarProject {
  return { path, name: path.slice(1), sessionCount: 1, lastOpenedAt: 5 };
}

beforeEach(() => {
  useAppStore.setState({
    cwd: '',
    projects: [],
    sessions: [],
    sessionOverrides: {},
    openFile: null,
  });
  window.localStorage.clear();
});

describe('deriveAgentStatus', () => {
  it('is ready when idle and error-free', () => {
    expect(deriveAgentStatus({ running: false, error: null, hasPendingPermission: false })).toBe(
      'ready',
    );
  });

  it('is working while the agent runs', () => {
    expect(deriveAgentStatus({ running: true, error: null, hasPendingPermission: false })).toBe(
      'working',
    );
  });

  it('needs attention on pending permission', () => {
    expect(deriveAgentStatus({ running: true, error: null, hasPendingPermission: true })).toBe(
      'needs-attention',
    );
  });

  it('needs attention on error even while running', () => {
    expect(deriveAgentStatus({ running: true, error: 'boom', hasPendingPermission: false })).toBe(
      'needs-attention',
    );
  });
});

describe('groupSessions', () => {
  const now = new Date(2026, 8, 7, 15, 0, 0).getTime();
  const today = startOfDay(now) + 3_600_000;
  const yesterday = startOfDay(now) - 3_600_000;
  const earlier = startOfDay(now) - 5 * 86_400_000;

  it('groups sessions into pinned/today/yesterday/earlier', () => {
    const groups = groupSessions(
      [
        entry('t', today),
        entry('y', yesterday),
        entry('e', earlier),
        entry('t2', today),
        entry('p', yesterday),
      ],
      { p: { pinned: true } },
      now,
    );
    expect(groups.map((g) => g.id)).toEqual(['pinned', 'today', 'yesterday', 'earlier']);
    expect(groups[0]!.sessions.map((s) => s.id)).toEqual(['p']);
    expect(groups[1]!.sessions.map((s) => s.id)).toEqual(['t', 't2']);
    expect(groups[2]!.sessions.map((s) => s.id)).toEqual(['y']);
    expect(groups[3]!.sessions.map((s) => s.id)).toEqual(['e']);
  });

  it('omits empty groups and archives', () => {
    const groups = groupSessions(
      [entry('a', today), entry('b', today)],
      { b: { archived: true } },
      now,
    );
    expect(groups.map((g) => g.id)).toEqual(['today']);
    expect(groups[0]!.sessions.map((s) => s.id)).toEqual(['a']);
  });

  it('sorts each group by most recent first', () => {
    const groups = groupSessions([entry('old', today - 1000), entry('new', today)], {}, now);
    expect(groups[0]!.sessions.map((s) => s.id)).toEqual(['new', 'old']);
  });
});

describe('session override actions', () => {
  it('renameSession updates the session title and stores an override', () => {
    useAppStore.setState({
      cwd: '/proj',
      sessions: [entry('s1', Date.now())],
      sessionOverrides: {},
    });
    useAppStore.getState().renameSession('s1', '  Refactor auth  ');
    const state = useAppStore.getState();
    expect(state.sessions[0]!.title).toBe('Refactor auth');
    expect(state.sessionOverrides.s1!.title).toBe('Refactor auth');
  });

  it('renameSession ignores blank titles', () => {
    useAppStore.setState({
      cwd: '/proj',
      sessions: [entry('s1', Date.now())],
      sessionOverrides: {},
    });
    useAppStore.getState().renameSession('s1', '   ');
    expect(useAppStore.getState().sessions[0]!.title).toBe('Session s1');
  });

  it('togglePin flips the pinned override', () => {
    useAppStore.setState({ cwd: '/proj', sessions: [], sessionOverrides: {} });
    useAppStore.getState().togglePin('s1');
    expect(useAppStore.getState().sessionOverrides.s1!.pinned).toBe(true);
    useAppStore.getState().togglePin('s1');
    expect(useAppStore.getState().sessionOverrides.s1!.pinned).toBe(false);
  });

  it('archiveSession marks the session archived', () => {
    useAppStore.setState({
      cwd: '/proj',
      sessions: [entry('s1', Date.now())],
      sessionOverrides: {},
    });
    useAppStore.getState().archiveSession('s1');
    expect(useAppStore.getState().sessionOverrides.s1!.archived).toBe(true);
  });

  it('persist overrides per project and reload on project switch', () => {
    useAppStore.setState({ cwd: '/proj-a', sessions: [], sessionOverrides: {} });
    useAppStore.getState().togglePin('s1');
    useAppStore.getState().setActiveProject('/proj-b');
    expect(useAppStore.getState().sessionOverrides).toEqual({});
    useAppStore.getState().setActiveProject('/proj-a');
    expect(useAppStore.getState().sessionOverrides.s1!.pinned).toBe(true);
  });
});

describe('projects persistence', () => {
  it('persists the projects list whenever it changes', () => {
    useAppStore.getState().setProjects([project('/a'), project('/b')]);
    expect(JSON.parse(window.localStorage.getItem('helion.projects') ?? '[]')).toHaveLength(2);

    useAppStore.getState().removeProject('/a');
    const stored = JSON.parse(window.localStorage.getItem('helion.projects') ?? '[]') as Array<{
      path: string;
    }>;
    expect(stored.map((p) => p.path)).toEqual(['/b']);
    expect(useAppStore.getState().projects.map((p) => p.path)).toEqual(['/b']);
  });

  it('restores the persisted projects list at startup', async () => {
    window.localStorage.setItem('helion.projects', JSON.stringify([project('/a')]));
    vi.resetModules();
    const { useAppStore: freshStore } = await import('../store.js');
    expect(freshStore.getState().projects).toEqual([project('/a')]);
  });

  it('drops malformed persisted entries instead of crashing', async () => {
    window.localStorage.setItem(
      'helion.projects',
      JSON.stringify([{ path: '/ok', name: 'ok' }, { nope: true }, 'junk']),
    );
    vi.resetModules();
    const { useAppStore: freshStore } = await import('../store.js');
    expect(freshStore.getState().projects).toEqual([
      { path: '/ok', name: 'ok', sessionCount: 0, lastOpenedAt: 0 },
    ]);
  });
});
