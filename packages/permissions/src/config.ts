// Loading and merging `permissions.json`.
//
// Before this module existed, `permissions.json` was only *reported* by
// `helion doctor` — no runtime path ever read it, so the documented rules
// had no effect. This module defines where the file comes from, which
// sources are trusted, and how several sources combine.
//
// Precedence and trust
// --------------------
//
// Sources, lowest to highest precedence:
//
//   1. built-in defaults   — always applied
//   2. user config         — `<configDir>/permissions.json`; trusted
//   3. project config      — `<cwd>/permissions.json`; UNTRUSTED by default
//   4. explicit file       — `--permissions <path>`; trusted, highest precedence
//
// The project config is untrusted for the same reason the project MCP
// config is: it can arrive with a cloned repository, and a repository must
// not be able to grant itself permission to run shell commands. It is applied
// only after exact-byte approval bound to the canonical workspace.
//
// How the sources combine
// -----------------------
//
// - Rule *lists* are unioned. The engine resolves them as `deny` > `allow`
//   > `ask`, so a rule from a lower-precedence source can never loosen a
//   rule from a higher-precedence one, and a deny from any source always
//   wins.
// - The `default` decision comes from the explicit file when it sets one.
//   Otherwise the most restrictive default among the applied sources wins
//   (`deny` > `ask` > `allow`), so a project cannot loosen the user's
//   default.

import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PermissionDecision } from '@helion/agent-core';
import { projectConfigTrustFingerprint } from '@helion/security';
import type { StaticRuleConfig } from './static.js';

export type PermissionConfigFile = {
  allow?: string[];
  deny?: string[];
  ask?: string[];
  default?: PermissionDecision;
};

export type PermissionConfigSourceKind = 'defaults' | 'user' | 'project' | 'explicit';

export type PermissionConfigSource = {
  kind: PermissionConfigSourceKind;
  path?: string;
  /** False when the source exists but was not trusted enough to apply. */
  applied: boolean;
  /** Why a source was not applied. */
  reason?: string;
};

export type LoadedPermissionConfig = {
  /** The merged rule set, ready for the static engine. */
  rules: StaticRuleConfig;
  /** The effective default decision for actions no rule matches. */
  defaultDecision: PermissionDecision;
  /** Whether a config explicitly selected a global unmatched-action default. */
  hasConfiguredDefault: boolean;
  /** Per-source diagnostics, for `helion doctor` and error messages. */
  sources: PermissionConfigSource[];
};

export class PermissionConfigError extends Error {
  constructor(
    public readonly filePath: string,
    message: string,
  ) {
    super(`invalid permissions config ${filePath}: ${message}`);
    this.name = 'PermissionConfigError';
  }
}

const RULE_LISTS = ['allow', 'deny', 'ask'] as const;
const DECISIONS: readonly PermissionDecision[] = ['allow', 'deny', 'ask'];

/** Most restrictive first. */
const DECISION_SEVERITY: Record<PermissionDecision, number> = {
  deny: 3,
  ask: 2,
  allow: 1,
};

/**
 * Parse and validate a permissions config file.
 *
 * A malformed file is an error, not a warning: a typo'd key would
 * otherwise leave the operator believing a rule is in force when it is not.
 */
export function parsePermissionConfig(raw: unknown, filePath: string): PermissionConfigFile {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new PermissionConfigError(filePath, 'expected a JSON object');
  }
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (![...RULE_LISTS, 'default'].includes(key)) {
      throw new PermissionConfigError(filePath, `unknown key "${key}"`);
    }
  }
  const out: PermissionConfigFile = {};
  for (const list of RULE_LISTS) {
    const value = obj[list];
    if (value === undefined) continue;
    if (!Array.isArray(value)) {
      throw new PermissionConfigError(filePath, `"${list}" must be an array of rule strings`);
    }
    const rules: string[] = [];
    for (const rule of value) {
      if (typeof rule !== 'string' || rule.trim().length === 0) {
        throw new PermissionConfigError(filePath, `"${list}" must contain non-empty strings`);
      }
      rules.push(rule.trim());
    }
    out[list] = rules;
  }
  const decision = obj.default;
  if (decision !== undefined) {
    if (typeof decision !== 'string' || !DECISIONS.includes(decision as PermissionDecision)) {
      throw new PermissionConfigError(filePath, `"default" must be one of ${DECISIONS.join(', ')}`);
    }
    out.default = decision as PermissionDecision;
  }
  return out;
}

/**
 * Merge the applied sources into one rule set.
 *
 * `sources` must be ordered lowest precedence first.
 */
export function mergePermissionConfigs(
  sources: Array<{ kind: PermissionConfigSourceKind; config: PermissionConfigFile }>,
): { rules: StaticRuleConfig; defaultDecision: PermissionDecision; hasConfiguredDefault: boolean } {
  const allow: string[] = [];
  const deny: string[] = [];
  const ask: string[] = [];
  let defaultDecision: PermissionDecision = 'ask';
  let explicitDecision: PermissionDecision | undefined;
  let hasConfiguredDefault = false;

  for (const source of sources) {
    for (const rule of source.config.allow ?? []) {
      if (!allow.includes(rule)) allow.push(rule);
    }
    for (const rule of source.config.deny ?? []) {
      if (!deny.includes(rule)) deny.push(rule);
    }
    for (const rule of source.config.ask ?? []) {
      if (!ask.includes(rule)) ask.push(rule);
    }
    const decision = source.config.default;
    if (decision === undefined) continue;
    hasConfiguredDefault = true;
    if (source.kind === 'explicit') {
      explicitDecision = decision;
      continue;
    }
    if (DECISION_SEVERITY[decision] > DECISION_SEVERITY[defaultDecision]) {
      defaultDecision = decision;
    }
  }

  if (explicitDecision !== undefined) defaultDecision = explicitDecision;

  return {
    rules: { allow, deny, ask },
    defaultDecision,
    hasConfiguredDefault,
  };
}

export type LoadPermissionConfigOptions = {
  /** The project directory. */
  cwd: string;
  /** The user configuration directory. Defaults to `~/.config/helion`. */
  configDir?: string;
  /** An explicit config file, overriding the project and user files. */
  explicitPath?: string;
};

function defaultConfigDir(): string {
  if (process.env.HELION_CONFIG_DIR) return process.env.HELION_CONFIG_DIR;
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appdata, 'helion');
  }
  if (process.env.XDG_CONFIG_HOME) return path.join(process.env.XDG_CONFIG_HOME, 'helion');
  return path.join(os.homedir(), '.config', 'helion');
}

async function readConfigFile(
  filePath: string,
): Promise<{ config: PermissionConfigFile } | { missing: true }> {
  const rawBytes = await readConfigBytes(filePath);
  if (rawBytes === null) return { missing: true };
  return { config: parseConfigBytes(rawBytes, filePath) };
}

async function readConfigBytes(filePath: string): Promise<Buffer | null> {
  try {
    return await fsp.readFile(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new PermissionConfigError(filePath, (err as Error)?.message ?? String(err));
  }
}

function parseConfigBytes(rawBytes: Buffer, filePath: string): PermissionConfigFile {
  const raw = rawBytes.toString('utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch (err) {
    throw new PermissionConfigError(
      filePath,
      `not valid JSON: ${(err as Error)?.message ?? String(err)}`,
    );
  }
  return parsePermissionConfig(parsed, filePath);
}

/**
 * Load and merge every applicable permissions config.
 *
 * Throws `PermissionConfigError` when a config file exists but cannot be
 * parsed. A malformed file is not silently ignored: the operator would
 * otherwise believe their rules are in force when they are not.
 */
export async function loadPermissionConfigs(
  opts: LoadPermissionConfigOptions,
): Promise<LoadedPermissionConfig> {
  const configDir = opts.configDir ?? defaultConfigDir();

  const sources: PermissionConfigSource[] = [];
  const applied: Array<{
    kind: PermissionConfigSourceKind;
    config: PermissionConfigFile;
  }> = [];

  // 1. Built-in defaults. The engine's own defaults already read as
  //    "allow reads, ask for everything else"; nothing to merge.
  sources.push({ kind: 'defaults', applied: true });
  applied.push({ kind: 'defaults', config: {} });

  // 2. User config — trusted.
  const userPath = path.join(configDir, 'permissions.json');
  const user = await readConfigFile(userPath);
  if ('missing' in user) {
    sources.push({ kind: 'user', path: userPath, applied: true, reason: 'not present' });
  } else {
    sources.push({ kind: 'user', path: userPath, applied: true });
    applied.push({ kind: 'user', config: user.config });
  }

  // 3. Project config — untrusted unless the operator approved this exact
  //    config digest for the canonical workspace.
  const projectPath = path.join(opts.cwd, 'permissions.json');
  const projectBytes = await readConfigBytes(projectPath);
  if (projectBytes === null) {
    sources.push({ kind: 'project', path: projectPath, applied: true, reason: 'not present' });
  } else {
    const fingerprint = await projectConfigTrustFingerprint(opts.cwd, projectBytes);
    const approvedFingerprint = process.env.HELION_TRUST_PROJECT_PERMISSIONS_SHA256;
    if (approvedFingerprint !== fingerprint) {
      sources.push({
        kind: 'project',
        path: projectPath,
        applied: false,
        reason: `project permissions.json is untrusted or changed; review it and set HELION_TRUST_PROJECT_PERMISSIONS_SHA256=${fingerprint}`,
      });
    } else {
      sources.push({ kind: 'project', path: projectPath, applied: true });
      applied.push({ kind: 'project', config: parseConfigBytes(projectBytes, projectPath) });
    }
  }

  // 4. Explicit file — trusted, highest precedence.
  if (opts.explicitPath !== undefined) {
    const explicit = await readConfigFile(opts.explicitPath);
    if ('missing' in explicit) {
      throw new PermissionConfigError(opts.explicitPath, 'file not found');
    }
    sources.push({ kind: 'explicit', path: opts.explicitPath, applied: true });
    applied.push({ kind: 'explicit', config: explicit.config });
  }

  const { rules, defaultDecision, hasConfiguredDefault } = mergePermissionConfigs(applied);
  return { rules, defaultDecision, hasConfiguredDefault, sources };
}
