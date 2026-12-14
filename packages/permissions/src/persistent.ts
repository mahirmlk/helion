import type {
  PermissionAction,
  PermissionDecision,
  PermissionEngine,
  PermissionExplanation,
  PermissionScope,
} from '@helion/agent-core';
import { permissionActionDigest } from '@helion/agent-core';
import {
  type PermissionLocalStore,
  type PersistedDecision,
  actionToRuleString,
} from './persist.js';
import { StaticPermissionEngine, type StaticRuleConfig } from './static.js';

export class PersistentPermissionEngine implements PermissionEngine {
  private readonly base: StaticPermissionEngine;
  private revision = 0;
  private pendingWrite: Promise<void> = Promise.resolve();

  constructor(
    rules: StaticRuleConfig,
    private readonly localStore: PermissionLocalStore,
    defaultDecision?: PermissionDecision,
  ) {
    this.base = new StaticPermissionEngine(rules, defaultDecision);
  }

  policyVersion(): string {
    return `${this.base.policyVersion()}:${this.revision}`;
  }

  async check(action: PermissionAction): Promise<PermissionDecision> {
    return (await this.explain(action)).decision;
  }

  async revalidate(action: PermissionAction): Promise<PermissionDecision> {
    return this.check(action);
  }

  async explain(action: PermissionAction): Promise<PermissionExplanation> {
    await this.pendingWrite;
    const base = await this.base.explain(action);
    if (base.decision !== 'ask') return base;

    const exactRule = exactActionKey(action);
    const decisions = await this.localStore.load();
    for (let index = decisions.length - 1; index >= 0; index -= 1) {
      const persisted = decisions[index];
      if (persisted?.rule === exactRule) {
        return {
          decision: persisted.decision,
          source: { kind: 'remembered', label: `project:${persisted.decision}` },
        };
      }
    }
    return base;
  }

  remember(action: PermissionAction, decision: PermissionDecision, scope: PermissionScope): void {
    if (scope === 'session') {
      this.base.remember(action, decision, scope);
      this.revision += 1;
      return;
    }
    if (scope === 'always') {
      this.revision += 1;
      this.pendingWrite = this.pendingWrite
        .then(() => this.persistDecision(action, decision))
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          process.stderr.write(`helion: could not persist project permission: ${message}\n`);
        });
    }
  }

  private async persistDecision(
    action: PermissionAction,
    decision: PermissionDecision,
  ): Promise<void> {
    const exactRule = exactActionKey(action);
    const decisions: PersistedDecision[] = (await this.localStore.load()).filter(
      (entry) => entry.rule !== exactRule,
    );
    decisions.push({
      rule: exactRule,
      decision: decision === 'allow' ? 'allow' : 'deny',
      recorded_at: Date.now(),
    });
    const contents = await this.localStore.save(decisions);
    await this.localStore.trustContents(contents);
  }
}

function exactActionKey(action: PermissionAction): string {
  return `${actionToRuleString(action)}#${permissionActionDigest(action)}`;
}
