import type {
  PermissionAction,
  PermissionAnswer,
  PermissionDecision,
  PermissionEngine,
  PermissionExplanation,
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
  private revision = 0;

  constructor(options: InteractiveEngineOptions) {
    this.base = new StaticPermissionEngine(options.base);
    this.prompt = options.prompt;
    this.localStore = options.localStore;
    this.sessionRules = { allow: [], deny: [], ask: [] };
  }

  async check(action: PermissionAction): Promise<PermissionDecision> {
    return (await this.explain(action)).decision;
  }

  policyVersion(): string {
    return `${this.base.policyVersion()}:${this.revision}`;
  }

  async explain(action: PermissionAction): Promise<PermissionExplanation> {
    const base = await this.base.explain(action);
    if (base.decision === 'deny') return base;
    if (base.decision === 'allow') return base;
    if (this.matchesSession(action, 'deny')) {
      return {
        decision: 'deny',
        source: { kind: 'remembered', label: 'session:deny' },
      };
    }
    const localDecision = await this.decisionByLocal(action);
    if (localDecision !== undefined) {
      return {
        decision: localDecision,
        source: { kind: 'remembered', label: `always:${localDecision}` },
      };
    }
    if (this.matchesSession(action, 'allow')) {
      return {
        decision: 'allow',
        source: { kind: 'remembered', label: 'session:allow' },
      };
    }

    // The prompt's answer crossed a trust boundary (a UI keypress, an IPC
    // frame). Normalize it against the closed vocabulary: an unrecognized
    // answer denies rather than falling through the switch and returning
    // `undefined` — which the agent would have treated as "not denied".
    const answer = normalizePermissionAnswer(await this.prompt(action));
    const source = { kind: 'user' as const, label: `user:${answer}` };
    switch (answer) {
      case 'allow':
        return { decision: 'allow', source, answer, scope: 'once' };
      case 'deny':
        return { decision: 'deny', source, answer, scope: 'once' };
      case 'allow_session':
        this.addToSession(action, 'allow');
        return { decision: 'allow', source, answer, scope: 'session' };
      case 'deny_always':
        await this.persistDecision(action, 'deny');
        return { decision: 'deny', source, answer, scope: 'always' };
      case 'allow_always':
        await this.persistDecision(action, 'allow');
        return { decision: 'allow', source, answer, scope: 'always' };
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
    if (!list.includes(rule)) {
      list.push(rule);
      this.revision += 1;
    }
  }

  private async persistDecision(
    action: PermissionAction,
    decision: 'allow' | 'deny',
  ): Promise<void> {
    if (!this.localStore) return;
    // Carry forward only decisions that already pass the store's trust gate.
    // An explicit approval replaces untrusted repository-supplied contents
    // before the newly saved file is trusted.
    const decisions = await this.localStore.load();
    const entry: PersistedDecision = {
      rule: actionToRuleString(action),
      decision,
      recorded_at: Date.now(),
    };
    decisions.push(entry);
    const contents = await this.localStore.save(decisions);
    await this.localStore.trustContents(contents);
    this.revision += 1;
  }

  private async decisionByLocal(action: PermissionAction): Promise<'allow' | 'deny' | undefined> {
    if (!this.localStore) return undefined;
    const decisions = await this.localStore.load();
    const rule = actionToRuleString(action);
    for (let index = decisions.length - 1; index >= 0; index -= 1) {
      const decision = decisions[index];
      if (decision && matchExact(decision.rule, rule)) return decision.decision;
    }
    return undefined;
  }

  private matchesSession(action: PermissionAction, decision: PermissionDecision): boolean {
    const list = decision === 'allow' ? this.sessionRules.allow : this.sessionRules.deny;
    return (list ?? []).some((rule) => matchRuleString(rule, action));
  }
}

function matchExact(ruleA: string, ruleB: string): boolean {
  return ruleA === ruleB;
}
