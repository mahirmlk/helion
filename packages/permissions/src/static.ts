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
  parseRule,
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
    if (isSensitiveAction(action)) {
      // A file that conventionally holds a secret is never allowed by a
      // blanket rule: it takes a rule that names the file (so the operator
      // decided about *this* file), or an explicit approval.
      return this.matchesSpecificRule(this.rules.allow, action) ? 'allow' : 'ask';
    }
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

  /** A rule that names the file itself, not just the tool. */
  private matchesSpecificRule(rules: Rule[], action: PermissionAction): boolean {
    return rules.some((r) => r.argPattern !== null && matchRule(r, action));
  }

  private defaultFor(action: PermissionAction): PermissionDecision {
    const tool = actionToolName(action);
    if (tool === 'read' || tool === 'glob' || tool === 'grep') return 'allow';
    if (tool === 'bash' || tool === 'write' || tool === 'edit') return 'ask';
    if (tool === 'network') return 'ask';
    return 'ask';
  }
}

/**
 * Approves everything except the actions an explicit deny rule matches.
 *
 * `--yolo` (and the `high` autonomy level) means "do not ask me" — not
 * "ignore the policy the operator wrote". A deny rule therefore stays in
 * force even when everything else is auto-approved.
 */
export class AutoApproveWithDeniesEngine implements PermissionEngine {
  private readonly denyRules: Rule[];

  constructor(denyRules: string[] = []) {
    this.denyRules = denyRules.map(parseRule);
  }

  async check(action: PermissionAction): Promise<PermissionDecision> {
    if (this.denyRules.some((rule) => matchRule(rule, action))) return 'deny';
    return 'allow';
  }

  remember(
    _action: PermissionAction,
    _decision: PermissionDecision,
    _scope: PermissionScope,
  ): void {}
}

/**
 * True when the action touches a file that conventionally holds a secret.
 */
export function isSensitiveAction(action: PermissionAction): boolean {
  return (action.kind === 'file_read' || action.kind === 'file_write') && action.sensitive === true;
}

export function rulesToConfig(rules: RuleSet): StaticRuleConfig {
  return {
    allow: rules.allow.map((r) => r.raw),
    deny: rules.deny.map((r) => r.raw),
    ask: rules.ask.map((r) => r.raw),
  };
}

export { actionArgument, actionToolName, matchRule, type Rule, type RuleSet };
