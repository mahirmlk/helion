import type { PermissionDecision, PermissionEngine } from '@helion/agent-core';
import {
  AutoApproveWithDeniesEngine,
  type PermissionConfigSource,
  StaticPermissionEngine,
  type StaticRuleConfig,
  loadPermissionConfigs,
} from '@helion/permissions';
import { autonomyRulesConfig } from './autonomy.js';

export type RuntimePermissions = {
  /** The merged rule set from every applicable config source. */
  rules: StaticRuleConfig;
  /** The effective default decision. */
  defaultDecision: PermissionDecision;
  /** Per-source diagnostics, for `helion doctor` and error messages. */
  sources: PermissionConfigSource[];
};

export type LoadRuntimePermissionsOptions = {
  /** The project directory. */
  cwd: string;
  /** An explicit config file (`--permissions <path>`). */
  explicitPath?: string;
  /** The user configuration directory. */
  configDir?: string;
};

/**
 * Load the permission rules that apply to this run.
 *
 * Before this existed, `permissions.json` was only reported by
 * `helion doctor` — no runtime path read it, so the documented rules had no
 * effect. See `@helion/permissions` for the precedence and trust rules.
 */
export async function loadRuntimePermissions(
  opts: LoadRuntimePermissionsOptions,
): Promise<RuntimePermissions> {
  const loaded = await loadPermissionConfigs({
    cwd: opts.cwd,
    ...(opts.explicitPath !== undefined ? { explicitPath: opts.explicitPath } : {}),
    ...(opts.configDir !== undefined ? { configDir: opts.configDir } : {}),
  });
  return {
    rules: loaded.rules,
    defaultDecision: loaded.defaultDecision,
    sources: loaded.sources,
  };
}

/**
 * Combine the autonomy level with the loaded rules.
 *
 * The autonomy level contributes *allow* rules; the config contributes its
 * own allow/deny/ask rules. A deny rule from any source always wins, so an
 * explicit restriction is never loosened by a higher autonomy level.
 */
export function mergeAutonomyRules(
  level: 'off' | 'low' | 'medium' | 'high',
  rules: StaticRuleConfig,
): StaticRuleConfig {
  const allow = [...(autonomyRulesConfig(level).allow ?? []), ...(rules.allow ?? [])];
  return {
    allow: [...new Set(allow)],
    deny: [...new Set(rules.deny ?? [])],
    ask: [...new Set(rules.ask ?? [])],
  };
}

/**
 * The engine for a turn.
 *
 * `high` autonomy (and `--yolo`) auto-approve every *prompt*, but an
 * explicit deny rule still wins: `--yolo` means "do not ask me", not
 * "ignore the policy the operator wrote".
 */
export function engineForAutonomy(
  level: 'off' | 'low' | 'medium' | 'high',
  rules: StaticRuleConfig,
  autoApprove: boolean,
): PermissionEngine {
  if (autoApprove || level === 'high') {
    return new AutoApproveWithDeniesEngine(rules.deny ?? []);
  }
  return new StaticPermissionEngine(mergeAutonomyRules(level, rules));
}
