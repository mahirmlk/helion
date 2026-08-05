export type HermesStatus = 'todo' | 'doing' | 'review' | 'done' | 'dropped';
export type HermesOwner = 'user' | 'agent' | 'system';

export type HermesTask = {
  id: string;
  title: string;
  description?: string;
  status: HermesStatus;
  owner: HermesOwner;
  dependsOn: string[];
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
  agentNotes?: string;
};

export { createManageBoardTool, getOrCreateBoard, clearBoard } from './tool.js';

export type BoardSnapshot = {
  sessionId: string;
  tasks: HermesTask[];
  updatedAt: number;
};

export const HERMES_COLUMNS: readonly HermesStatus[] = [
  'todo',
  'doing',
  'review',
  'done',
  'dropped',
] as const;

export function generateId(): string {
  return `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export class HermesBoard {
  private tasks: Map<string, HermesTask> = new Map();

  constructor(
    public readonly sessionId: string,
    seed: HermesTask[] = [],
  ) {
    for (const t of seed) this.tasks.set(t.id, t);
  }

  list(filter?: { status?: HermesStatus }): HermesTask[] {
    const out: HermesTask[] = [];
    for (const t of this.tasks.values()) {
      if (filter?.status && t.status !== filter.status) continue;
      out.push(t);
    }
    return out.sort((a, b) => a.createdAt - b.createdAt);
  }

  get(id: string): HermesTask | undefined {
    return this.tasks.get(id);
  }

  add(input: {
    title: string;
    description?: string;
    owner?: HermesOwner;
    dependsOn?: string[];
  }): HermesTask {
    const now = Date.now();
    const task: HermesTask = {
      id: generateId(),
      title: input.title,
      ...(input.description !== undefined ? { description: input.description } : {}),
      status: 'todo',
      owner: input.owner ?? 'user',
      dependsOn: input.dependsOn ?? [],
      createdAt: now,
      updatedAt: now,
    };
    this.tasks.set(task.id, task);
    return task;
  }

  update(
    id: string,
    patch: Partial<Pick<HermesTask, 'title' | 'description' | 'agentNotes'>>,
  ): HermesTask | undefined {
    const cur = this.tasks.get(id);
    if (!cur) return undefined;
    const next: HermesTask = {
      ...cur,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.agentNotes !== undefined ? { agentNotes: patch.agentNotes } : {}),
      updatedAt: Date.now(),
    };
    this.tasks.set(id, next);
    return next;
  }

  move(id: string, status: HermesStatus, owner?: HermesOwner): HermesTask | undefined {
    const cur = this.tasks.get(id);
    if (!cur) return undefined;
    const now = Date.now();
    const next: HermesTask = {
      ...cur,
      status,
      ...(owner !== undefined ? { owner } : {}),
      updatedAt: now,
      ...(status === 'done' || status === 'dropped' ? { closedAt: now } : {}),
    };
    this.tasks.set(id, next);
    return next;
  }

  close(id: string, status: 'done' | 'dropped' = 'done'): HermesTask | undefined {
    return this.move(id, status);
  }

  nextReady(): HermesTask | undefined {
    const open = this.list().filter((t) => t.status === 'todo' || t.status === 'doing');
    for (const t of open) {
      const depsMet = t.dependsOn.every((depId) => {
        const dep = this.tasks.get(depId);
        return dep && dep.status === 'done';
      });
      if (depsMet) return t;
    }
    return undefined;
  }

  snapshot(): BoardSnapshot {
    return {
      sessionId: this.sessionId,
      tasks: this.list(),
      updatedAt: Date.now(),
    };
  }

  static fromSnapshot(snap: BoardSnapshot): HermesBoard {
    return new HermesBoard(snap.sessionId, snap.tasks);
  }
}

export function renderBoard(board: HermesBoard): string {
  const lines: string[] = [];
  lines.push(`# kanban (${board.sessionId})`);
  lines.push('');
  for (const col of HERMES_COLUMNS) {
    const tasks = board.list({ status: col });
    lines.push(`## ${col} (${tasks.length})`);
    for (const t of tasks) {
      const dep = t.dependsOn.length > 0 ? `  ↳ deps: ${t.dependsOn.length}` : '';
      lines.push(`  - [${t.id}] ${t.title}  (${t.owner})${dep}`);
    }
    if (tasks.length === 0) lines.push('  (empty)');
    lines.push('');
  }
  return lines.join('\n');
}
