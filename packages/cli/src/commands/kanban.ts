import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { HermesBoard, type HermesStatus, renderBoard } from '@helion/hermes';

export type KanbanFlags = {
  cwd: string;
  sessionId: string;
  subcommand: 'show' | 'add' | 'move' | 'close' | 'list';
  title?: string;
  description?: string;
  taskId?: string;
  status?: HermesStatus;
  dependsOn?: string;
};

const KANBAN_FILE = '.helion/kanban.json';

export async function runKanbanCli(flags: KanbanFlags): Promise<void> {
  const board = await loadOrCreateBoard(flags.cwd, flags.sessionId);
  switch (flags.subcommand) {
    case 'show': {
      process.stdout.write(renderBoard(board));
      break;
    }
    case 'list': {
      const tasks = board.list();
      if (tasks.length === 0) {
        process.stdout.write('(no tasks)\n');
        return;
      }
      for (const t of tasks) {
        process.stdout.write(`${t.id}\t[${t.status}]\t${t.title}\n`);
      }
      break;
    }
    case 'add': {
      if (!flags.title) throw new Error('helion kanban add requires --title');
      const t = board.add({
        title: flags.title,
        ...(flags.description !== undefined ? { description: flags.description } : {}),
        ...(flags.dependsOn ? { dependsOn: flags.dependsOn.split(',').map((s) => s.trim()) } : {}),
      });
      await saveBoard(flags.cwd, flags.sessionId, board);
      process.stdout.write(`added ${t.id}\n`);
      break;
    }
    case 'move': {
      if (!flags.taskId || !flags.status) {
        throw new Error('helion kanban move requires <id> <status>');
      }
      const t = board.move(flags.taskId, flags.status);
      if (!t) throw new Error(`task not found: ${flags.taskId}`);
      await saveBoard(flags.cwd, flags.sessionId, board);
      process.stdout.write(`moved ${t.id} to ${t.status}\n`);
      break;
    }
    case 'close': {
      if (!flags.taskId) throw new Error('helion kanban close requires <id>');
      const t = board.close(flags.taskId, 'done');
      if (!t) throw new Error(`task not found: ${flags.taskId}`);
      await saveBoard(flags.cwd, flags.sessionId, board);
      process.stdout.write(`closed ${t.id}\n`);
      break;
    }
  }
}

async function loadOrCreateBoard(cwd: string, sessionId: string): Promise<HermesBoard> {
  const file = path.join(cwd, KANBAN_FILE);
  if (await fileExists(file)) {
    const raw = await fsp.readFile(file, 'utf8');
    const parsed = JSON.parse(raw) as {
      sessionId: string;
      tasks: HermesBoard extends { snapshot(): infer S }
        ? S extends { tasks: infer T }
          ? T
          : never
        : never;
    };
    if (parsed.sessionId === sessionId) {
      return HermesBoard.fromSnapshot({
        sessionId: parsed.sessionId,
        tasks: parsed.tasks,
        updatedAt: Date.now(),
      });
    }
  }
  return new HermesBoard(sessionId);
}

async function saveBoard(cwd: string, sessionId: string, board: HermesBoard): Promise<void> {
  const file = path.join(cwd, KANBAN_FILE);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, JSON.stringify(board.snapshot(), null, 2), 'utf8');
  void sessionId;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}
