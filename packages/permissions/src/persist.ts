import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { PermissionAction } from '@helion/agent-core';
import { actionArgument, actionToolName, parseRule } from './patterns.js';

export type PersistedDecision = {
  rule: string;
  decision: 'allow' | 'deny';
  recorded_at: number;
};

export type PermissionLocalFile = {
  decisions: PersistedDecision[];
};

const FILENAME = 'permissions.local.json';

export class PermissionLocalStore {
  constructor(public readonly filePath: string) {}

  static forProject(projectRoot: string): PermissionLocalStore {
    return new PermissionLocalStore(path.join(projectRoot, '.helion', FILENAME));
  }

  async load(): Promise<PersistedDecision[]> {
    try {
      const raw = await fsp.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as PermissionLocalFile;
      return Array.isArray(parsed.decisions) ? parsed.decisions : [];
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
  }

  async save(decisions: PersistedDecision[]): Promise<void> {
    await fsp.mkdir(path.dirname(this.filePath), { recursive: true });
    const out: PermissionLocalFile = { decisions };
    await fsp.writeFile(this.filePath, JSON.stringify(out, null, 2), 'utf8');
  }
}

export function actionToRuleString(action: PermissionAction): string {
  const tool = actionToolName(action);
  const arg = actionArgument(action);
  if (arg === null) return tool;
  if (/[A-Za-z0-9_\-./:]+/.test(arg)) return `${tool}(${arg})`;
  return `${tool}(${quoteIfNeeded(arg)})`;
}

function quoteIfNeeded(s: string): string {
  if (/[A-Za-z0-9_\-./:]+/.test(s)) return s;
  return `"${s.replace(/"/g, '\\"')}"`;
}

export async function isAlreadyAllowed(
  store: PermissionLocalStore,
  action: PermissionAction,
): Promise<boolean> {
  const decisions = await store.load();
  return decisions.some((d) => d.decision === 'allow' && matchRuleString(d.rule, action));
}

export function matchRuleString(ruleStr: string, action: PermissionAction): boolean {
  const rule = parseRule(ruleStr);
  if (rule.tool.toLowerCase() !== actionToolName(action).toLowerCase()) return false;
  if (rule.regex === null) return true;
  const arg = actionArgument(action);
  return arg !== null && rule.regex.test(arg);
}
