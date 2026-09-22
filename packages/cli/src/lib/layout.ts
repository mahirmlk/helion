import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { defaultConfigDir } from './paths.js';

export type LayoutConfig = {
  sessionsWidth: number;
  contextWidth: number;
};

export const DEFAULT_LAYOUT: LayoutConfig = { sessionsWidth: 22, contextWidth: 30 };

/** Floor kept for the chat column when side panels are clamped. */
export const MIN_CHAT_WIDTH = 44;

/**
 * Shrink side-panel widths proportionally so `sessions + context` fits the
 * terminal while keeping MIN_CHAT_WIDTH columns for chat. Panels collapse to
 * 0 on very narrow terminals instead of squeezing chat to nothing.
 */
export function clampPanelWidths(args: {
  columns: number;
  sessionsWidth: number;
  contextWidth: number;
  showSessions: boolean;
  showContext: boolean;
}): { sessions: number; context: number } {
  let sessions = args.showSessions ? Math.max(0, Math.round(args.sessionsWidth)) : 0;
  let context = args.showContext ? Math.max(0, Math.round(args.contextWidth)) : 0;
  const avail = Math.max(0, args.columns - MIN_CHAT_WIDTH);
  const total = sessions + context;
  if (total > avail && total > 0) {
    const scale = avail / total;
    sessions = Math.floor(sessions * scale);
    context = Math.floor(context * scale);
  }
  return { sessions, context };
}

export function layoutConfigPath(): string {
  return path.join(defaultConfigDir(), 'layout.json');
}

export async function loadLayout(): Promise<LayoutConfig> {
  try {
    const raw = await fsp.readFile(layoutConfigPath(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<LayoutConfig>;
    const sessionsWidth = asWidth(parsed.sessionsWidth, DEFAULT_LAYOUT.sessionsWidth);
    const contextWidth = asWidth(parsed.contextWidth, DEFAULT_LAYOUT.contextWidth);
    return { sessionsWidth, contextWidth };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export async function saveLayout(config: LayoutConfig): Promise<void> {
  const dir = path.dirname(layoutConfigPath());
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(layoutConfigPath(), JSON.stringify(config, null, 2), 'utf-8');
}

export type WorkspaceLayout = {
  id: string;
  name: string;
  sessionsWidth: number;
  contextWidth: number;
  createdAt: number;
};

export function workspacesPath(): string {
  return path.join(defaultConfigDir(), 'workspaces.json');
}

/** Named workspace layouts saved via `/workspace-save`. Empty when none saved. */
export async function loadWorkspaces(): Promise<WorkspaceLayout[]> {
  try {
    const raw = await fsp.readFile(workspacesPath(), 'utf-8');
    const parsed = JSON.parse(raw) as { workspaces?: unknown };
    if (!parsed || !Array.isArray(parsed.workspaces)) return [];
    const out: WorkspaceLayout[] = [];
    for (const w of parsed.workspaces) {
      if (typeof w !== 'object' || w === null) continue;
      const rec = w as Partial<WorkspaceLayout>;
      if (typeof rec.id !== 'string' || typeof rec.name !== 'string') continue;
      out.push({
        id: rec.id,
        name: rec.name,
        sessionsWidth: asWidth(rec.sessionsWidth, DEFAULT_LAYOUT.sessionsWidth),
        contextWidth: asWidth(rec.contextWidth, DEFAULT_LAYOUT.contextWidth),
        createdAt: typeof rec.createdAt === 'number' ? rec.createdAt : Date.now(),
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function saveWorkspace(name: string, config: LayoutConfig): Promise<WorkspaceLayout> {
  const id = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (!id) throw new Error('workspace name must contain letters or numbers');
  const existing = await loadWorkspaces();
  const entry: WorkspaceLayout = {
    id,
    name,
    sessionsWidth: asWidth(config.sessionsWidth, DEFAULT_LAYOUT.sessionsWidth),
    contextWidth: asWidth(config.contextWidth, DEFAULT_LAYOUT.contextWidth),
    createdAt: Date.now(),
  };
  const next = [...existing.filter((w) => w.id !== id), entry];
  await fsp.mkdir(path.dirname(workspacesPath()), { recursive: true });
  await fsp.writeFile(workspacesPath(), JSON.stringify({ workspaces: next }, null, 2), 'utf-8');
  return entry;
}

export async function loadWorkspace(nameOrId: string): Promise<WorkspaceLayout | null> {
  const key = nameOrId.toLowerCase();
  const all = await loadWorkspaces();
  return all.find((w) => w.id === key || w.name.toLowerCase() === key) ?? null;
}

function asWidth(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(60, Math.max(14, Math.round(value)));
}
