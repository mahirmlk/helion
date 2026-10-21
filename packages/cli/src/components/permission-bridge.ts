import type { PermissionAction } from '@helion/agent-core';
import { useCliStore } from '../state/store.js';

export type PermissionDecision =
  | 'allow'
  | 'deny'
  | 'allow_session'
  | 'allow_always'
  | 'deny_always';

let counter = 0;
function newId(): string {
  counter = (counter + 1) % 1_000_000;
  return `perm_${Date.now().toString(36)}_${counter.toString(36)}`;
}

export function resolvePermissionViaUI(request: PermissionAction): Promise<PermissionDecision> {
  const store = useCliStore.getState();
  return new Promise<PermissionDecision>((resolve) => {
    const detail = describePermission(request);
    const id = newId();
    store.enqueuePermission({
      id,
      tool: request.kind,
      detail,
      ...(request.kind === 'shell' ? { cwd: request.cwd } : {}),
      resolve: (decision) => resolve(decision),
    });
    useCliStore.setState((s) => ({
      messages: [
        ...s.messages,
        {
          kind: 'info',
          id,
          text: `Permission requested: ${describePermission(request)}`,
          at: Date.now(),
        },
      ],
    }));
  });
}

export function describePermission(action: PermissionAction): string {
  switch (action.kind) {
    case 'file_read':
      return `read ${action.path}${action.sensitive === true ? ' (sensitive file)' : ''}`;
    case 'file_write':
      return `write ${action.path}${action.sensitive === true ? ' (sensitive file)' : ''}`;
    case 'shell':
      return `run ${action.command} in ${action.cwd}`;
    case 'network':
      return `fetch ${action.url}`;
    case 'subagent':
      return `${action.tool}: ${action.task}`;
    case 'other':
      // An unknown tool is usually an MCP server or a plugin. The user has to
      // know which one — and what it was asked to do — before they approve
      // it.
      return `use ${action.tool}${describeOrigin(action)}${describeArgs(action.args)}`;
  }
}

/** The origin of an action, when it is not a built-in. */
function describeOrigin(action: PermissionAction): string {
  if (action.origin === undefined || action.origin === 'builtin') return '';
  const source = action.kind === 'other' ? action.source : undefined;
  const from = source === undefined ? action.origin : `${action.origin} ${source}`;
  return ` (from ${from})`;
}

/** The arguments of a call, when they are short enough to show. */
function describeArgs(args: unknown): string {
  if (args === undefined) return '';
  let text: string;
  try {
    text = typeof args === 'string' ? args : JSON.stringify(args);
  } catch {
    return '';
  }
  if (text === undefined) return '';
  const cap = 200;
  return text.length > cap ? ` ${text.slice(0, cap)}…` : ` ${text}`;
}
