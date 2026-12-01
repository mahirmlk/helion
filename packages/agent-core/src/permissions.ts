import type {
  PermissionAction,
  PermissionDecision,
  PermissionEngine,
  PermissionExplanation,
  PermissionScope,
} from './types.js';

const engineSource = (label: string) => ({ kind: 'engine' as const, label });

export class AutoApprovePermissionEngine implements PermissionEngine {
  async check(_action: PermissionAction): Promise<PermissionDecision> {
    return 'allow';
  }

  async explain(_action: PermissionAction): Promise<PermissionExplanation> {
    return { decision: 'allow', source: engineSource('auto-approve') };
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

  async explain(action: PermissionAction): Promise<PermissionExplanation> {
    const decision = await this.check(action);
    return {
      decision,
      source: engineSource(
        action.kind === 'file_read' && action.sensitive === true
          ? 'read-only:sensitive-file'
          : `read-only:${action.kind}`,
      ),
    };
  }
}

export class DenyAllPermissionEngine implements PermissionEngine {
  async check(_action: PermissionAction): Promise<PermissionDecision> {
    return 'deny';
  }

  async explain(_action: PermissionAction): Promise<PermissionExplanation> {
    return { decision: 'deny', source: engineSource('deny-all') };
  }
}

export class AskAllPermissionEngine implements PermissionEngine {
  async check(_action: PermissionAction): Promise<PermissionDecision> {
    return 'ask';
  }

  async explain(_action: PermissionAction): Promise<PermissionExplanation> {
    return { decision: 'ask', source: engineSource('ask-all') };
  }
}

export class CallbackPermissionEngine implements PermissionEngine {
  private remembered = new Map<string, PermissionDecision>();
  private revision = 0;

  constructor(
    private readonly resolver: (action: PermissionAction) => Promise<PermissionDecision>,
  ) {}

  async check(action: PermissionAction): Promise<PermissionDecision> {
    const key = this.keyOf(action);
    const cached = this.remembered.get(key);
    if (cached) return cached;
    return this.resolver(action);
  }

  async explain(action: PermissionAction): Promise<PermissionExplanation> {
    const cached = this.remembered.get(this.keyOf(action));
    if (cached) {
      return {
        decision: cached,
        source: { kind: 'remembered', label: 'callback:remembered' },
      };
    }
    return {
      decision: await this.resolver(action),
      source: engineSource('callback'),
    };
  }

  policyVersion(): string {
    return `callback:${this.revision}`;
  }

  remember(action: PermissionAction, decision: PermissionDecision, scope: PermissionScope): void {
    if (scope === 'session' || scope === 'always') {
      this.remembered.set(this.keyOf(action), decision);
      this.revision += 1;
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
