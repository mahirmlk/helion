import type { StateCreator } from 'zustand';
import { loadJson, saveJson } from '../../lib/persist.js';
import { listSessions } from '../ipc.js';
import type { AppStore, ChatMessage, OpenFile, SidebarProject } from '../types.js';

export type SessionEntry = {
  id: string;
  title: string;
  model: string;
  createdAt: number;
  updatedAt: number;
  lastOutcome?: string | null;
  lastChecks?: string | null;
};

export type SessionOverride = {
  title?: string | undefined;
  pinned?: boolean | undefined;
  archived?: boolean | undefined;
};

export type AgentStatus = 'ready' | 'working' | 'needs-attention';

export type SessionGroupId = 'pinned' | 'today' | 'yesterday' | 'earlier';

export type SessionGroup = {
  id: SessionGroupId;
  label: string;
  sessions: SessionEntry[];
};

const GROUP_LABELS: Record<SessionGroupId, string> = {
  pinned: 'Pinned',
  today: 'Today',
  yesterday: 'Yesterday',
  earlier: 'Earlier',
};

export function deriveAgentStatus(input: {
  running: boolean;
  error: string | null;
  hasPendingPermission: boolean;
}): AgentStatus {
  if (input.hasPendingPermission || input.error !== null) return 'needs-attention';
  if (input.running) return 'working';
  return 'ready';
}

export function startOfDay(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function groupSessions(
  sessions: SessionEntry[],
  overrides: Record<string, SessionOverride>,
  now: number,
): SessionGroup[] {
  const todayStart = startOfDay(now);
  const yesterdayStart = todayStart - 86_400_000;
  const groups: Record<SessionGroupId, SessionEntry[]> = {
    pinned: [],
    today: [],
    yesterday: [],
    earlier: [],
  };
  for (const session of sessions) {
    const override = overrides[session.id];
    if (override?.archived === true) continue;
    if (override?.pinned === true) {
      groups.pinned.push(session);
    } else if (session.updatedAt >= todayStart) {
      groups.today.push(session);
    } else if (session.updatedAt >= yesterdayStart) {
      groups.yesterday.push(session);
    } else {
      groups.earlier.push(session);
    }
  }
  for (const list of Object.values(groups)) {
    list.sort((a, b) => b.updatedAt - a.updatedAt);
  }
  return (Object.keys(groups) as SessionGroupId[])
    .filter((id) => groups[id].length > 0)
    .map((id) => ({ id, label: GROUP_LABELS[id], sessions: groups[id]! }));
}

function overridesStorageKey(cwd: string): string {
  return `helion.sessions.${encodeURIComponent(cwd)}`;
}

const PROJECTS_STORAGE_KEY = 'helion.projects';

function parseProjects(value: unknown): SidebarProject[] {
  if (!Array.isArray(value)) return [];
  const projects: SidebarProject[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    if (typeof record.path !== 'string' || record.path.length === 0) continue;
    if (typeof record.name !== 'string') continue;
    projects.push({
      path: record.path,
      name: record.name,
      ...(record.pinned === true ? { pinned: true } : {}),
      sessionCount: typeof record.sessionCount === 'number' ? record.sessionCount : 0,
      lastOpenedAt: typeof record.lastOpenedAt === 'number' ? record.lastOpenedAt : 0,
    });
  }
  return projects;
}

function persistProjects(projects: SidebarProject[]): void {
  saveJson(PROJECTS_STORAGE_KEY, projects);
}

function persistOverrides(cwd: string, overrides: Record<string, SessionOverride>): void {
  if (cwd.length === 0) return;
  saveJson(overridesStorageKey(cwd), overrides);
}

export function sessionDisplayTitle(input: {
  sessionId: string | null;
  messages: ChatMessage[];
  sessions: SessionEntry[];
  overrides: Record<string, SessionOverride>;
}): string {
  if (input.sessionId === null) return 'Chat';
  const override = input.overrides[input.sessionId];
  if (override?.title !== undefined && override.title.trim().length > 0) return override.title;
  const session = input.sessions.find((s) => s.id === input.sessionId);
  if (session && session.title.trim().length > 0) return session.title;
  const firstUser = input.messages.find((m) => m.role === 'user');
  if (firstUser && firstUser.text.trim().length > 0) {
    return truncateTitle(firstUser.text.trim());
  }
  return 'Untitled session';
}

function truncateTitle(text: string): string {
  const single = text.replace(/\s+/g, ' ');
  return single.length > 48 ? `${single.slice(0, 47)}\u2026` : single;
}

export type WorkspaceState = {
  projects: SidebarProject[];
  cwd: string;
  sessions: SessionEntry[];
  sessionOverrides: Record<string, SessionOverride>;
  openFile: OpenFile | null;
  setProjects(projects: SidebarProject[]): void;
  setActiveProject(cwd: string): void;
  setSessions(sessions: SessionEntry[]): void;
  renameSession(sessionId: string, title: string): void;
  togglePin(sessionId: string): void;
  archiveSession(sessionId: string): void;
  setOpenFile(file: OpenFile | null): void;
  removeProject(path: string): void;
  refreshSessions(): Promise<void>;
  cycleSession(delta: 1 | -1): void;
};

export const createWorkspaceSlice: StateCreator<AppStore, [], [], WorkspaceState> = (set, get) => ({
  projects: parseProjects(loadJson<unknown>(PROJECTS_STORAGE_KEY, [])),
  cwd: '',
  sessions: [],
  sessionOverrides: {},
  openFile: null,

  setProjects(projects) {
    set({ projects });
    persistProjects(projects);
  },

  removeProject(path) {
    const projects = get().projects.filter((p) => p.path !== path);
    set({ projects });
    persistProjects(projects);
  },

  setActiveProject(cwd) {
    const overrides = loadJson<Record<string, SessionOverride>>(overridesStorageKey(cwd), {});
    set({ cwd, sessionOverrides: overrides });
  },

  setSessions(sessions) {
    set({ sessions });
  },

  renameSession(sessionId, title) {
    const trimmed = title.trim();
    if (trimmed.length === 0) return;
    const cwd = get().cwd;
    const overrides = {
      ...get().sessionOverrides,
      [sessionId]: { ...get().sessionOverrides[sessionId], title: trimmed },
    };
    set({
      sessionOverrides: overrides,
      sessions: get().sessions.map((s) => (s.id === sessionId ? { ...s, title: trimmed } : s)),
    });
    persistOverrides(cwd, overrides);
  },

  togglePin(sessionId) {
    const cwd = get().cwd;
    const current = get().sessionOverrides[sessionId]?.pinned === true;
    const overrides = {
      ...get().sessionOverrides,
      [sessionId]: { ...get().sessionOverrides[sessionId], pinned: !current },
    };
    set({ sessionOverrides: overrides });
    persistOverrides(cwd, overrides);
  },

  archiveSession(sessionId) {
    const cwd = get().cwd;
    const overrides = {
      ...get().sessionOverrides,
      [sessionId]: { ...get().sessionOverrides[sessionId], archived: true },
    };
    set({ sessionOverrides: overrides });
    persistOverrides(cwd, overrides);
  },

  setOpenFile(file) {
    set({ openFile: file });
  },

  async refreshSessions() {
    const cwd = get().cwd;
    if (!cwd) return;
    try {
      const metadata = await listSessions(cwd);
      const sessions: SessionEntry[] = metadata.map((m) => ({
        id: m.id,
        title: m.title,
        model: m.model,
        createdAt: m.createdAt,
        updatedAt: m.updatedAt,
        lastOutcome: m.lastOutcome ?? null,
        lastChecks: m.lastChecks ?? null,
      }));
      set({ sessions });
      const projects = get().projects.slice();
      const idx = projects.findIndex((p) => p.path === cwd);
      if (idx >= 0) {
        projects[idx] = { ...projects[idx]!, sessionCount: sessions.length };
        set({ projects });
      }
    } catch {
      // best effort
    }
  },

  cycleSession(delta) {
    const { sessions, sessionOverrides, id, running } = get();
    if (running) return;
    const active = sessions
      .filter((s) => sessionOverrides[s.id]?.archived !== true)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    if (active.length === 0) return;
    const currentIdx = active.findIndex((s) => s.id === id);
    const nextIdx =
      currentIdx === -1
        ? delta === 1
          ? 0
          : active.length - 1
        : (currentIdx + delta + active.length) % active.length;
    const next = active[nextIdx];
    if (next === undefined || next.id === id) return;
    get().navigate({ name: 'chat', sessionId: next.id });
  },
});
