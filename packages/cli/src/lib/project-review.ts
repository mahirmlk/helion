import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { PermissionLocalStore, loadPermissionConfigs } from '@helion/permissions';
import { resolveEnvInterpolation } from './models-config.js';
import { loadModelsConfig } from './models-config.js';
import { defaultConfigDir } from './paths.js';
import { RULE_SOURCES, loadProjectRuleSource } from './project-rules.js';

/**
 * Typed, redacted pre-session review snapshot for one project
 * (HELION_SHIP §7.2): which rule files exist (never their content),
 * which hook events are configured (never commands), the endpoint host
 * (never credentials), and the project trust state (short fingerprint
 * prefix only). Built from the same loaders the runtime uses, so the
 * pane cannot drift from real behavior.
 */
export type ProjectReviewSnapshot = {
  cwd: string;
  rules: {
    sources: Array<{ path: string; present: boolean }>;
    active: { source: string; trusted: boolean; digestShort: string; truncated: boolean } | null;
  };
  hooks: {
    user: { present: boolean; events: string[] };
    project: { present: boolean; allowed: boolean; events: string[] };
  };
  endpoint: {
    providerId: string;
    model: string;
    host: string | null;
    source: string;
    sourcePath: string | null;
  };
  permissions: {
    sources: Array<{ kind: string; applied: boolean; file: string | null }>;
  };
  trust: { state: 'trusted' | 'untrusted' | 'not-configured'; fingerprintShort: string | null };
};

const HOOK_KEYS = ['pre-tool-call', 'post-tool-call', 'pre-edit', 'post-edit'] as const;

async function hookEvents(file: string): Promise<{ present: boolean; events: string[] }> {
  let raw: string;
  try {
    raw = await fsp.readFile(file, 'utf8');
  } catch {
    return { present: false, events: [] };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { present: true, events: [] };
    }
    const events = Object.keys(parsed).filter((k) => (HOOK_KEYS as readonly string[]).includes(k));
    return { present: true, events: events.sort() };
  } catch {
    return { present: true, events: [] };
  }
}

async function filePresent(file: string): Promise<boolean> {
  try {
    await fsp.access(file);
    return true;
  } catch {
    return false;
  }
}

function endpointHost(baseURL: string | undefined): string | null {
  if (!baseURL) return null;
  try {
    return new URL(baseURL).host;
  } catch {
    return null;
  }
}

export async function buildProjectReview(cwd: string): Promise<ProjectReviewSnapshot> {
  const root = path.resolve(cwd);
  const configDir = defaultConfigDir();

  const sources: Array<{ path: string; present: boolean }> = [];
  for (const candidate of RULE_SOURCES) {
    sources.push({
      path: candidate.path.split(path.sep).join('/'),
      present: await filePresent(path.join(root, candidate.path)),
    });
  }
  const active = await loadProjectRuleSource(root);

  const userHooks = await hookEvents(path.join(configDir, 'hooks.json'));
  const projectHookFile = path.join(root, '.helion', 'hooks.json');
  const projectHooksRaw = await hookEvents(projectHookFile);
  const projectAllowed = process.env.HELION_ALLOW_PROJECT_HOOKS === '1';

  const loaded = await loadModelsConfig();
  const resolved = resolveEnvInterpolation(loaded.config, loaded.providers);
  const defaultSlot = resolved.config.default;
  const providerEntry = resolved.providers[defaultSlot.providerId];
  const host = endpointHost(providerEntry?.baseURL);

  const permissionLoad = await loadPermissionConfigs({ cwd: root, configDir });
  const permissionSources = permissionLoad.sources.map((s) => ({
    kind: s.kind,
    applied: s.applied,
    file: s.path ? path.basename(s.path) : null,
  }));

  const trust = await PermissionLocalStore.forProject(root, configDir).describeTrust();

  return {
    cwd: root,
    rules: {
      sources,
      active: active
        ? {
            source: active.source,
            trusted: active.trusted,
            digestShort: active.digest.slice(0, 12),
            truncated: active.truncated,
          }
        : null,
    },
    hooks: {
      user: userHooks,
      project: {
        present: projectHooksRaw.present,
        allowed: projectAllowed,
        events: projectAllowed ? projectHooksRaw.events : [],
      },
    },
    endpoint: {
      providerId: defaultSlot.providerId,
      model: defaultSlot.model,
      host,
      source: loaded.source,
      sourcePath: loaded.path ? path.basename(loaded.path) : null,
    },
    permissions: { sources: permissionSources },
    trust,
  };
}
