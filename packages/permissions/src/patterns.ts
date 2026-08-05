import type { PermissionAction } from '@helion/agent-core';

export type Rule = {
  raw: string;
  tool: string;
  argPattern: string | null;
  regex: RegExp | null;
};

export type RuleSet = {
  allow: Rule[];
  deny: Rule[];
  ask: Rule[];
};

export function parseRule(raw: string): Rule {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { raw, tool: '', argPattern: null, regex: null };
  }
  const m = trimmed.match(/^([A-Za-z_][\w-]*)(?:\((.*)\))?$/);
  if (!m) {
    return { raw, tool: trimmed, argPattern: null, regex: null };
  }
  const tool = m[1] ?? trimmed;
  const argPattern = m[2];
  let regex: RegExp | null = null;
  if (argPattern !== undefined) {
    try {
      const escaped = argPattern.replace(/[.+^$|[\]\\{}()]/g, '\\$&');
      const pattern = escaped.replace(/:\*/g, '.*').replace(/\*/g, '.*').replace(/\?/g, '.');
      regex = new RegExp(`^${pattern}`);
    } catch {
      regex = null;
    }
  }
  return { raw, tool, argPattern: argPattern ?? null, regex };
}

export function matchRule(rule: Rule, action: PermissionAction): boolean {
  if (rule.tool.toLowerCase() !== actionToolName(action).toLowerCase()) return false;
  if (rule.regex === null) return true;
  const arg = actionArgument(action);
  if (arg === null) return false;
  return rule.regex.test(arg);
}

export function actionToolName(action: PermissionAction): string {
  switch (action.kind) {
    case 'file_read':
      return 'read';
    case 'file_write':
      return 'write';
    case 'shell':
      return 'bash';
    case 'network':
      return 'network';
    case 'subagent':
      return 'subagent';
  }
}

export function actionArgument(action: PermissionAction): string | null {
  switch (action.kind) {
    case 'file_read':
    case 'file_write':
      return action.path;
    case 'shell':
      return action.command;
    case 'network':
      return action.url;
    case 'subagent':
      return action.task || action.tool;
  }
}

export function parseRuleSet(json: {
  allow?: string[];
  deny?: string[];
  ask?: string[];
}): RuleSet {
  return {
    allow: (json.allow ?? []).map(parseRule),
    deny: (json.deny ?? []).map(parseRule),
    ask: (json.ask ?? []).map(parseRule),
  };
}
