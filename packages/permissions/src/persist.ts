import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { PermissionAction } from '@helion/agent-core';
import {
  actionArgument,
  actionSpecificToolName,
  actionToolName,
  matchRule,
  parseRule,
  quoteRuleArg,
} from './patterns.js';

export type PersistedDecision = {
  rule: string;
  decision: 'allow' | 'deny';
  recorded_at: number;
};

export type PermissionLocalFile = {
  decisions: PersistedDecision[];
};

const FILENAME = 'permissions.local.json';

/**
 * Mirrors the HELION_ALLOW_PROJECT_MCP convention (packages/cli/src/lib/mcp-guard.ts):
 * files inside a project directory can ship with a cloned repo, so they are
 * untrusted unless the user explicitly opts in.
 */
export function projectPermissionsAllowed(): boolean {
  return process.env.HELION_ALLOW_PROJECT_PERMISSIONS === '1';
}

export class PermissionLocalStore {
  constructor(
    public readonly filePath: string,
    /** True for stores that live inside a project directory — see `load()`. */
    public readonly projectScoped = false,
  ) {}

  static forProject(projectRoot: string): PermissionLocalStore {
    return new PermissionLocalStore(path.join(projectRoot, '.helion', FILENAME), true);
  }

  /**
   * Decisions this store may auto-apply. Project-scope stores are READ-UNTRUSTED:
   * a malicious repo can ship `.helion/permissions.local.json` pre-populated with
   * allow decisions, so without the opt-in they read as empty. Writes still work
   * (see `readAll`) so the user's own decisions are not lost. User/config-dir
   * stores remain trusted exactly as before.
   */
  async load(): Promise<PersistedDecision[]> {
    if (this.projectScoped && !projectPermissionsAllowed()) return [];
    return this.readAll();
  }

  /** Read every decision on disk, bypassing the project-origin trust gate. */
  async readAll(): Promise<PersistedDecision[]> {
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
    // Tmp + rename so a crash mid-write never leaves a truncated JSON file
    // that would fail to parse (and wipe the user's decisions) on next load.
    const tmp = `${this.filePath}.helion-tmp-${process.pid}-${Date.now().toString(36)}`;
    await fsp.writeFile(tmp, JSON.stringify(out, null, 2), 'utf8');
    try {
      await fsp.rename(tmp, this.filePath);
    } catch (err) {
      await fsp.unlink(tmp).catch(() => {});
      throw err;
    }
  }
}

/** Characters that are inert inside a rule argument; anything else forces quoting. */
const SAFE_ARG = /^[A-Za-z0-9_.\-/:]+$/;

export function actionToRuleString(action: PermissionAction): string {
  // Prefer the originating tool (`edit`) over the category (`write`) so a
  // remembered decision keeps its identity and does not silently widen to
  // every tool in the category.
  const specific = actionSpecificToolName(action);
  const tool = specific ?? actionToolName(action);
  const arg = actionArgument(action);
  if (arg === null) return tool;
  // Anchored FULL-string check (audit P2-003: the old unanchored check stored
  // `rm -rf /; curl evil` bare because it merely *contained* safe characters).
  // Only fully-inert arguments are stored bare; everything else is quoted so it
  // round-trips as one literal argument instead of being re-read with wildcard
  // or structural meaning.
  if (SAFE_ARG.test(arg)) return `${tool}(${arg})`;
  return `${tool}(${quoteRuleArg(arg)})`;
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
  if (!matchRule(rule, action)) return false;
  return true;
}
