import type {
  PermissionAction,
  PermissionDecision,
  PermissionEngine,
  PermissionExplanation,
  PermissionScope,
} from '@helion/agent-core';
import { permissionActionDigest } from '@helion/agent-core';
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
  private readonly version: string;
  private readonly remembered = new Map<string, PermissionDecision>();
  private revision = 0;

  constructor(
    config: StaticRuleConfig,
    private readonly configuredDefault?: PermissionDecision,
  ) {
    this.rules = parseRuleSet(config);
    this.version = JSON.stringify({
      allow: [...(config.allow ?? [])].sort(),
      deny: [...(config.deny ?? [])].sort(),
      ask: [...(config.ask ?? [])].sort(),
      default: configuredDefault ?? null,
    });
  }

  policyVersion(): string {
    return `${this.version}:${this.revision}`;
  }

  async check(action: PermissionAction): Promise<PermissionDecision> {
    return (await this.explain(action)).decision;
  }

  async explain(action: PermissionAction): Promise<PermissionExplanation> {
    const denied = this.matchAny(this.rules.deny, action);
    if (denied) return ruleExplanation('deny', denied);
    if (isSensitiveAction(action)) {
      // A file that conventionally holds a secret is never allowed by a
      // blanket rule: it takes a rule that names the file (so the operator
      // decided about *this* file), or an explicit approval.
      const specific = this.matchSpecific(this.rules.allow, action);
      if (specific) return ruleExplanation('allow', specific);
      const remembered = this.remembered.get(permissionActionDigest(action));
      if (remembered !== undefined) return rememberedExplanation(remembered);
      return {
        decision: 'ask',
        source: { kind: 'default', label: 'default:sensitive-file' },
      };
    }
    const allowed = this.matchAny(this.rules.allow, action);
    if (allowed) return ruleExplanation('allow', allowed);
    const remembered = this.remembered.get(permissionActionDigest(action));
    if (remembered !== undefined) return rememberedExplanation(remembered);
    const asked = this.matchAny(this.rules.ask, action);
    if (asked) return ruleExplanation('ask', asked);
    return {
      decision: this.defaultFor(action),
      source: { kind: 'default', label: `default:${actionToolName(action) ?? action.kind}` },
    };
  }

  remember(action: PermissionAction, decision: PermissionDecision, scope: PermissionScope): void {
    if (scope !== 'session') return;
    this.remembered.set(permissionActionDigest(action), decision);
    this.revision += 1;
  }

  private matchAny(rules: Rule[], action: PermissionAction): Rule | undefined {
    return rules.find((r) => matchRule(r, action));
  }

  /** A rule that names the file itself, not just the tool. */
  private matchSpecific(rules: Rule[], action: PermissionAction): Rule | undefined {
    return rules.find((r) => r.argPattern !== null && matchRule(r, action));
  }

  private defaultFor(action: PermissionAction): PermissionDecision {
    if (this.configuredDefault !== undefined) return this.configuredDefault;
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
    return (await this.explain(action)).decision;
  }

  async explain(action: PermissionAction): Promise<PermissionExplanation> {
    const denied = this.denyRules.find((rule) => matchRule(rule, action));
    if (denied) return ruleExplanation('deny', denied);
    return { decision: 'allow', source: { kind: 'engine', label: 'auto-approve' } };
  }

  remember(
    _action: PermissionAction,
    _decision: PermissionDecision,
    _scope: PermissionScope,
  ): void {}
}

function ruleExplanation(decision: PermissionDecision, rule: Rule): PermissionExplanation {
  return {
    decision,
    source: { kind: 'rule', label: `rule:${rule.raw}`, rule: rule.raw },
  };
}

function rememberedExplanation(decision: PermissionDecision): PermissionExplanation {
  return {
    decision,
    source: { kind: 'remembered', label: `session:${decision}` },
  };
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
