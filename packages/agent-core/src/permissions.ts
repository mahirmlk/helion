import type {
  PermissionAction,
  PermissionDecision,
  PermissionEngine,
  PermissionScope,
} from './types.js';

export class AutoApprovePermissionEngine implements PermissionEngine {
  async check(_action: PermissionAction): Promise<PermissionDecision> {
    return 'allow';
  }
}

export class DenyAllPermissionEngine implements PermissionEngine {
  async check(_action: PermissionAction): Promise<PermissionDecision> {
    return 'deny';
  }
}

export class AskAllPermissionEngine implements PermissionEngine {
  async check(_action: PermissionAction): Promise<PermissionDecision> {
    return 'ask';
  }
}

export class CallbackPermissionEngine implements PermissionEngine {
  private remembered = new Map<string, PermissionDecision>();

  constructor(
    private readonly resolver: (action: PermissionAction) => Promise<PermissionDecision>,
  ) {}

  async check(action: PermissionAction): Promise<PermissionDecision> {
    const key = this.keyOf(action);
    const cached = this.remembered.get(key);
    if (cached) return cached;
    return this.resolver(action);
  }

  remember(action: PermissionAction, decision: PermissionDecision, scope: PermissionScope): void {
    if (scope === 'session' || scope === 'always') {
      this.remembered.set(this.keyOf(action), decision);
    }
  }

  private keyOf(action: PermissionAction): string {
    switch (action.kind) {
      case 'file_read':
        return `file_read:${action.path}`;
      case 'file_write':
        return `file_write:${action.path}`;
      case 'shell':
        return `shell:${action.command}:${action.cwd}`;
      case 'network':
        return `network:${action.url}`;
      case 'subagent':
        return `subagent:${action.tool}:${action.task}`;
    }
  }
}
