import type { AgentAction } from '../../state/slices/chat.js';
import type { ChatMessage, PendingPermission } from '../../state/types.js';

export type ActivityCategory = 'agent' | 'files' | 'terminal' | 'errors' | 'permissions';

export type ActivityFilter = 'all' | ActivityCategory;

export type ActivityEventStatus = 'running' | 'ok' | 'error';

export type ActivityEvent = {
  id: string;
  at: number;
  category: ActivityCategory;
  label: string;
  target: string | null;
  status: ActivityEventStatus;
};

const TOOL_START_GLYPH = '\u2699';

function isTerminalTool(toolName: string): boolean {
  const lowered = toolName.toLowerCase();
  return (
    lowered.includes('bash') ||
    lowered.includes('shell') ||
    lowered.includes('terminal') ||
    lowered.includes('run')
  );
}

function basename(path: string): string {
  const norm = path.replace(/\\/g, '/').replace(/\/+$/, '');
  const slash = norm.lastIndexOf('/');
  return slash === -1 ? norm : norm.slice(slash + 1);
}

function startTimesByTool(messages: ChatMessage[]): Map<string, number[]> {
  const times = new Map<string, number[]>();
  for (const message of messages) {
    if (message.toolName === undefined) continue;
    if (!message.text.startsWith(TOOL_START_GLYPH)) continue;
    const list = times.get(message.toolName);
    if (list !== undefined) list.push(message.createdAt);
    else times.set(message.toolName, [message.createdAt]);
  }
  return times;
}

export function deriveActivityEvents(input: {
  messages: ChatMessage[];
  agentActions: AgentAction[];
  changedFiles: string[];
  pendingPermission: PendingPermission | null;
  now: number;
}): ActivityEvent[] {
  const times = startTimesByTool(input.messages);
  const cursors = new Map<string, number>();
  const events: ActivityEvent[] = [];

  for (const action of input.agentActions) {
    const toolTimes = times.get(action.toolName);
    const cursor = cursors.get(action.toolName) ?? 0;
    cursors.set(action.toolName, cursor + 1);
    const at =
      toolTimes !== undefined && cursor < toolTimes.length ? toolTimes[cursor]! : input.now;
    const category: ActivityCategory =
      action.status === 'error'
        ? 'errors'
        : isTerminalTool(action.toolName)
          ? 'terminal'
          : action.target !== null
            ? 'files'
            : 'agent';
    events.push({
      id: `action:${action.id}`,
      at,
      category,
      label: action.label,
      target: action.target,
      status: action.status === 'running' ? 'running' : action.status === 'error' ? 'error' : 'ok',
    });
  }

  for (const message of input.messages) {
    if (message.role !== 'error' || message.toolName !== undefined) continue;
    events.push({
      id: `msg:${message.id}`,
      at: message.createdAt,
      category: 'errors',
      label: message.text,
      target: null,
      status: 'error',
    });
  }

  if (input.pendingPermission !== null) {
    events.push({
      id: `permission:${input.pendingPermission.requestId}`,
      at: input.pendingPermission.receivedAt,
      category: 'permissions',
      label: `Needs permission: ${input.pendingPermission.tool}`,
      target: input.pendingPermission.path ?? null,
      status: 'running',
    });
  }

  const coveredTargets = new Set(
    input.agentActions.map((a) => a.target).filter((t): t is string => t !== null),
  );
  for (const path of input.changedFiles) {
    if (coveredTargets.has(path)) continue;
    events.push({
      id: `file:${path}`,
      at: input.now,
      category: 'files',
      label: `Edited ${basename(path)}`,
      target: path,
      status: 'ok',
    });
  }

  return events.sort((a, b) => b.at - a.at);
}

export function filterActivityEvents(
  events: ActivityEvent[],
  filter: ActivityFilter,
): ActivityEvent[] {
  if (filter === 'all') return events;
  return events.filter((event) => event.category === filter);
}

export function formatActivityTime(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}
