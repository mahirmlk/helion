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
      return `use ${action.tool}`;
  }
}
