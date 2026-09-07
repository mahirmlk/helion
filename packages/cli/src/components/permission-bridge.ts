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
    const detail = describeAction(request);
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
          text: `Permission requested: ${describeAction(request)}`,
          at: Date.now(),
        },
      ],
    }));
  });
}

function describeAction(action: PermissionAction): string {
  switch (action.kind) {
    case 'file_read':
      return `Read ${action.path}`;
    case 'file_write':
      return `Write ${action.path}`;
    case 'shell':
      return `Run shell command in ${action.cwd}: ${action.command}`;
    case 'network':
      return `Network request to ${action.url}`;
    case 'subagent':
      return `Spawn ${action.tool} subagent for: ${action.task}`;
    default:
      return `Permission: ${JSON.stringify(action)}`;
  }
}
