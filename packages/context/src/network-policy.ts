import type {
  PermissionAction,
  PermissionDecision,
  PermissionEngine,
  PermissionExplanation,
} from '@helion/agent-core';

export class NetworkPolicyPermissionEngine implements PermissionEngine {
  constructor(
    private readonly inner: PermissionEngine,
    private readonly allowNetwork: boolean,
  ) {}

  async check(action: PermissionAction): Promise<PermissionDecision> {
    if (!this.allowNetwork && action.kind === 'network') return 'deny';
    return this.inner.check(action);
  }

  async revalidate(action: PermissionAction): Promise<PermissionDecision> {
    if (!this.allowNetwork && action.kind === 'network') return 'deny';
    return this.inner.revalidate ? this.inner.revalidate(action) : this.inner.check(action);
  }

  async explain(action: PermissionAction): Promise<PermissionExplanation> {
    if (!this.allowNetwork && action.kind === 'network') {
      return {
        decision: 'deny',
        source: { kind: 'engine', label: 'sandbox-policy:allowNetwork=false' },
      };
    }
    if (this.inner.explain) return this.inner.explain(action);
    return {
      decision: await this.inner.check(action),
      source: { kind: 'engine', label: 'permission-engine' },
    };
  }

  policyVersion(): string {
    return `${this.inner.policyVersion?.() ?? 'permission-engine'}:network=${this.allowNetwork}`;
  }

  remember(
    action: PermissionAction,
    decision: PermissionDecision,
    scope: 'once' | 'session' | 'always',
  ): void {
    this.inner.remember?.(action, decision, scope);
  }
}
