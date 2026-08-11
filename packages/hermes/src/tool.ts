import type { JSONSchema, Tool, ToolContext, ToolResult } from '@helion/agent-core';
import { errorResult, textResult } from '@helion/agent-core';
import { HermesBoard, type HermesOwner, type HermesStatus, type HermesTask } from '@helion/hermes';

const boardCache = new Map<string, HermesBoard>();
const MAX_BOARDS = 64;

export function getOrCreateBoard(sessionId: string, _seed?: HermesTask[]): HermesBoard {
  let b = boardCache.get(sessionId);
  if (!b) {
    b = new HermesBoard(sessionId);
    boardCache.set(sessionId, b);
    if (boardCache.size > MAX_BOARDS) {
      const oldest = boardCache.keys().next().value;
      if (oldest !== undefined && oldest !== sessionId) boardCache.delete(oldest);
    }
  } else {
    // Refresh LRU order so hot sessions are not the first evicted.
    boardCache.delete(sessionId);
    boardCache.set(sessionId, b);
  }
  return b;
}

export function clearBoard(sessionId: string): void {
  boardCache.delete(sessionId);
}

const ACTION_SCHEMA: JSONSchema = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['create', 'list', 'move', 'close', 'update'],
      description: 'The action to perform',
    },
    title: { type: 'string', description: 'Task title (for create)' },
    description: { type: 'string', description: 'Optional task description' },
    taskId: { type: 'string', description: 'Task id (for move/close/update)' },
    status: {
      type: 'string',
      enum: ['todo', 'doing', 'review', 'done', 'dropped'],
      description: 'New status (for move)',
    },
    owner: {
      type: 'string',
      enum: ['user', 'agent', 'system'],
      description: 'Optional owner override',
    },
    dependsOn: {
      type: 'array',
      items: { type: 'string' },
      description: 'Task ids this task depends on',
    },
  },
  required: ['action'],
  additionalProperties: false,
};

export function createManageBoardTool(getBoard: () => HermesBoard): Tool {
  return {
    name: 'manage_board',
    description: 'Manage the per-session kanban board. Use this to track tasks.',
    parameters: ACTION_SCHEMA,
    tags: ['hermes'],
    execute: async (args, _ctx: ToolContext): Promise<ToolResult> => {
      const a = (args ?? {}) as {
        action?: string;
        title?: string;
        description?: string;
        taskId?: string;
        status?: HermesStatus;
        owner?: HermesOwner;
        dependsOn?: string[];
      };
      const board = getBoard();
      switch (a.action) {
        case 'create': {
          if (!a.title) return errorResult('error: title is required for create');
          const t = board.add({
            title: a.title,
            ...(a.description !== undefined ? { description: a.description } : {}),
            owner: a.owner ?? 'agent',
            ...(a.dependsOn ? { dependsOn: a.dependsOn } : {}),
          });
          return textResult(`created task ${t.id} (${t.title})`);
        }
        case 'list': {
          const tasks = board.list();
          return textResult(
            tasks.length === 0
              ? 'no tasks'
              : tasks.map((t) => `${t.id} [${t.status}] ${t.title}`).join('\n'),
          );
        }
        case 'move': {
          if (!a.taskId || !a.status)
            return errorResult('error: taskId and status are required for move');
          const t = board.move(a.taskId, a.status, a.owner);
          return t
            ? textResult(`moved ${t.id} to ${t.status}`)
            : errorResult(`error: task ${a.taskId} not found`);
        }
        case 'close': {
          if (!a.taskId) return errorResult('error: taskId is required for close');
          const t = board.close(a.taskId, 'done');
          return t
            ? textResult(`closed ${t.id}`)
            : errorResult(`error: task ${a.taskId} not found`);
        }
        case 'update': {
          if (!a.taskId) return errorResult('error: taskId is required for update');
          const t = board.update(a.taskId, {
            ...(a.title !== undefined ? { title: a.title } : {}),
            ...(a.description !== undefined ? { description: a.description } : {}),
          });
          return t
            ? textResult(`updated ${t.id}`)
            : errorResult(`error: task ${a.taskId} not found`);
        }
        default:
          return errorResult(`error: unknown action ${String(a.action)}`);
      }
    },
  };
}
