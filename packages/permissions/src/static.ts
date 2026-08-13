import type {
  PermissionAction,
  PermissionDecision,
  PermissionEngine,
  PermissionScope,
} from '@helion/agent-core';
import {
  type Rule,
  type RuleSet,
  actionArgument,
  actionToolName,
  matchRule,
  parseRuleSet,
} from './patterns.js';

export type StaticRuleConfig = {
  allow?: string[];
  deny?: string[];
  ask?: string[];
};

export class StaticPermissionEngine implements PermissionEngine {
  private readonly rules: RuleSet;

  constructor(config: StaticRuleConfig) {
    this.rules = parseRuleSet(config);
  }

  async check(action: PermissionAction): Promise<PermissionDecision> {
    if (this.matchesAny(this.rules.deny, action)) return 'deny';
    if (this.matchesAny(this.rules.allow, action)) return 'allow';
    if (this.matchesAny(this.rules.ask, action)) return 'ask';
    return this.defaultFor(action);
  }

  remember(
    _action: PermissionAction,
    _decision: PermissionDecision,
    _scope: PermissionScope,
  ): void {}

  private matchesAny(rules: Rule[], action: PermissionAction): boolean {
    return rules.some((r) => matchRule(r, action));
  }

  private defaultFor(action: PermissionAction): PermissionDecision {
    const tool = actionToolName(action);
    if (tool === 'read' || tool === 'glob' || tool === 'grep') return 'allow';
    if (tool === 'bash' || tool === 'write' || tool === 'edit') return 'ask';
    if (tool === 'network') return 'ask';
    return 'ask';
  }
}

export function rulesToConfig(rules: RuleSet): StaticRuleConfig {
  return {
    allow: rules.allow.map((r) => r.raw),
    deny: rules.deny.map((r) => r.raw),
    ask: rules.ask.map((r) => r.raw),
  };
}

export { actionArgument, actionToolName, matchRule, type Rule, type RuleSet };
