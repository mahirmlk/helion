export type BoardStatus = 'todo' | 'doing' | 'review' | 'done' | 'dropped';
export type BoardOwner = 'user' | 'agent' | 'system';

export type BoardTask = {
  id: string;
  title: string;
  description?: string;
  status: BoardStatus;
  owner: BoardOwner;
  dependsOn: string[];
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
  agentNotes?: string;
};

export { createManageBoardTool, getOrCreateBoard, clearBoard } from './tool.js';

export type BoardSnapshot = {
  sessionId: string;
  tasks: BoardTask[];
  updatedAt: number;
};

export const BOARD_COLUMNS: readonly BoardStatus[] = [
  'todo',
  'doing',
  'review',
  'done',
  'dropped',
] as const;

export function generateId(): string {
  return `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export class Board {
  private tasks: Map<string, BoardTask> = new Map();

  constructor(
    public readonly sessionId: string,
    seed: BoardTask[] = [],
  ) {
    for (const t of seed) this.tasks.set(t.id, t);
  }

  list(filter?: { status?: BoardStatus }): BoardTask[] {
    const out: BoardTask[] = [];
    for (const t of this.tasks.values()) {
      if (filter?.status && t.status !== filter.status) continue;
      out.push(t);
    }
    return out.sort((a, b) => a.createdAt - b.createdAt);
  }

  get(id: string): BoardTask | undefined {
    return this.tasks.get(id);
  }

  add(input: {
    title: string;
    description?: string;
    owner?: BoardOwner;
    dependsOn?: string[];
  }): BoardTask {
    const now = Date.now();
    const task: BoardTask = {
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
    patch: Partial<Pick<BoardTask, 'title' | 'description' | 'agentNotes'>>,
  ): BoardTask | undefined {
    const cur = this.tasks.get(id);
    if (!cur) return undefined;
    const next: BoardTask = {
      ...cur,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.agentNotes !== undefined ? { agentNotes: patch.agentNotes } : {}),
      updatedAt: Date.now(),
    };
    this.tasks.set(id, next);
    return next;
  }

  move(id: string, status: BoardStatus, owner?: BoardOwner): BoardTask | undefined {
    const cur = this.tasks.get(id);
    if (!cur) return undefined;
    const now = Date.now();
    const next: BoardTask = {
      ...cur,
      status,
      ...(owner !== undefined ? { owner } : {}),
      updatedAt: now,
      ...(status === 'done' || status === 'dropped' ? { closedAt: now } : {}),
    };
    this.tasks.set(id, next);
    return next;
  }

  close(id: string, status: 'done' | 'dropped' = 'done'): BoardTask | undefined {
    return this.move(id, status);
  }

  nextReady(): BoardTask | undefined {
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

  static fromSnapshot(snap: BoardSnapshot): Board {
    return new Board(snap.sessionId, snap.tasks);
  }
}

export function renderBoard(board: Board): string {
  const lines: string[] = [];
  lines.push(`# kanban (${board.sessionId})`);
  lines.push('');
  for (const col of BOARD_COLUMNS) {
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
