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

/**
 * Fail-closed default for agents constructed without an explicit engine:
 * read-only investigation is allowed (the standard coding-agent posture for
 * reads), while writes, shell, network, and subagents are denied. Embeddings
 * that want more must pass their own engine — never an implicit auto-approve.
 *
 * A file that conventionally holds a secret (`.env`, a private key, …) is
 * denied even for reads: the operator has to opt in explicitly.
 */
export class ReadonlyPermissionEngine implements PermissionEngine {
  async check(action: PermissionAction): Promise<PermissionDecision> {
    if (action.kind === 'file_read') {
      return action.sensitive === true ? 'deny' : 'allow';
    }
    return 'deny';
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
      case 'other':
        return `other:${action.tool}`;
    }
  }
}
