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
  // `[\s\S]*` (not `.*`) so arguments containing newlines still round-trip.
  const m = trimmed.match(/^([A-Za-z_][\w-]*)(?:\(([\s\S]*)\))?$/);
  if (!m) {
    return { raw, tool: trimmed, argPattern: null, regex: null };
  }
  const tool = m[1] ?? trimmed;
  const argPattern = m[2];
  let regex: RegExp | null = null;
  if (argPattern !== undefined) {
    regex = argPatternToRegex(argPattern);
  }
  return { raw, tool, argPattern: argPattern ?? null, regex };
}

/**
 * Build the matcher for a rule's parenthesized argument.
 *
 * Security invariants (audit P2-003):
 * - Patterns are anchored at BOTH ends. An exact argument (`Bash(git push)`)
 *   matches exactly that command — never a prefix-superset such as
 *   `git push --force origin main`. Openness comes only from explicit wildcards.
 * - Unquoted arguments support deliberate wildcards: `:*` (the prefix idiom,
 *   e.g. `Bash(git:*)`), `*` (any run of characters), `?` (one character).
 * - Quoted arguments (produced by `quoteRuleArg`, used when persisting
 *   approvals) are matched literally — characters that would otherwise act as
 *   wildcards lose their meaning — so a persisted approval round-trips as
 *   exactly the argument the user approved.
 */
export function argPatternToRegex(argPattern: string): RegExp | null {
  try {
    const quoted = isQuotedArg(argPattern);
    const body = quoted ? unquoteArg(argPattern) : argPattern;
    // Escape every regex metacharacter — including `*` and `?` — so the body
    // matches literally by default.
    const escaped = body.replace(/[.+^$|[\]\\{}()*?]/g, '\\$&');
    // Re-introduce wildcards only for unquoted patterns. Match the escaped
    // forms (`\*`, `\?`) because the pass above escaped them.
    const pattern = quoted
      ? escaped
      : escaped.replace(/:\\\*/g, '.*').replace(/\\\*/g, '.*').replace(/\\\?/g, '.');
    return new RegExp(`^${pattern}$`);
  } catch {
    return null;
  }
}

/**
 * Quote an argument so `parseRule` reads it back as ONE literal argument with no
 * wildcard meaning. Pairs with `unquoteArg` below.
 */
export function quoteRuleArg(s: string): string {
  return `"${s.replace(/"/g, '\\"')}"`;
}

function isQuotedArg(s: string): boolean {
  return s.length >= 2 && s.startsWith('"') && s.endsWith('"');
}

function unquoteArg(s: string): string {
  // Positional (first/last char) rather than escape-aware parsing, so bodies
  // that themselves end in a backslash still round-trip.
  return s.slice(1, -1).replace(/\\"/g, '"');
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
    case 'other':
      return action.tool;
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
    case 'other':
      return null;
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
