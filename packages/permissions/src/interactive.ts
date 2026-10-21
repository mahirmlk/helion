import type {
  PermissionAction,
  PermissionAnswer,
  PermissionDecision,
  PermissionEngine,
  PermissionScope,
} from '@helion/agent-core';
import { normalizePermissionAnswer } from '@helion/agent-core';
import {
  type PermissionLocalStore,
  type PersistedDecision,
  actionToRuleString,
  matchRuleString,
} from './persist.js';
import { StaticPermissionEngine, type StaticRuleConfig } from './static.js';

export type InteractivePrompt = (action: PermissionAction) => Promise<PermissionAnswer>;

export type InteractiveEngineOptions = {
  base: StaticRuleConfig;
  prompt: InteractivePrompt;
  localStore?: PermissionLocalStore;
};

export class InteractivePermissionEngine implements PermissionEngine {
  private readonly base: StaticPermissionEngine;
  private readonly prompt: InteractivePrompt;
  private readonly localStore: PermissionLocalStore | undefined;
  private readonly sessionRules: StaticRuleConfig;

  constructor(options: InteractiveEngineOptions) {
    this.base = new StaticPermissionEngine(options.base);
    this.prompt = options.prompt;
    this.localStore = options.localStore;
    this.sessionRules = { allow: [], deny: [], ask: [] };
  }

  async check(action: PermissionAction): Promise<PermissionDecision> {
    const baseDecision = await this.base.check(action);
    if (baseDecision === 'deny') return 'deny';
    if (baseDecision === 'allow') return 'allow';
    if (this.matchesSession(action, 'deny')) return 'deny';
    if (await this.isAllowedByLocal(action)) return 'allow';
    if (this.matchesSession(action, 'allow')) return 'allow';

    // The prompt's answer crossed a trust boundary (a UI keypress, an IPC
    // frame). Normalize it against the closed vocabulary: an unrecognized
    // answer denies rather than falling through the switch and returning
    // `undefined` — which the agent would have treated as "not denied".
    const answer = normalizePermissionAnswer(await this.prompt(action));
    switch (answer) {
      case 'allow':
        return 'allow';
      case 'deny':
        return 'deny';
      case 'allow_session':
        this.addToSession(action, 'allow');
        return 'allow';
      case 'deny_always':
        await this.persistDecision(action, 'deny');
        return 'deny';
      case 'allow_always':
        await this.persistDecision(action, 'allow');
        return 'allow';
    }
  }

  remember(action: PermissionAction, decision: PermissionDecision, scope: PermissionScope): void {
    if (scope === 'session') {
      this.addToSession(action, decision);
      return;
    }
    if (scope === 'always') {
      void this.persistDecision(action, decision === 'allow' ? 'allow' : 'deny');
    }
  }

  private addToSession(action: PermissionAction, decision: PermissionDecision): void {
    const rule = actionToRuleString(action);
    const list = decision === 'allow' ? this.sessionRules.allow : this.sessionRules.deny;
    if (!list) return;
    if (!list.includes(rule)) list.push(rule);
  }

  private async persistDecision(
    action: PermissionAction,
    decision: 'allow' | 'deny',
  ): Promise<void> {
    if (!this.localStore) return;
    // readAll(), not load(): load() suppresses project-scope stores that have
    // not been opted into, and appending to the suppressed (empty) list would
    // silently wipe the persisted file.
    const decisions = await this.localStore.readAll();
    const entry: PersistedDecision = {
      rule: actionToRuleString(action),
      decision,
      recorded_at: Date.now(),
    };
    decisions.push(entry);
    await this.localStore.save(decisions);
  }

  private async isAllowedByLocal(action: PermissionAction): Promise<boolean> {
    if (!this.localStore) return false;
    const decisions = await this.localStore.load();
    const rule = actionToRuleString(action);
    return decisions.some((d) => d.decision === 'allow' && matchExact(d.rule, rule));
  }

  private matchesSession(action: PermissionAction, decision: PermissionDecision): boolean {
    const list = decision === 'allow' ? this.sessionRules.allow : this.sessionRules.deny;
    return (list ?? []).some((rule) => matchRuleString(rule, action));
  }
}

function matchExact(ruleA: string, ruleB: string): boolean {
  return ruleA === ruleB;
}
