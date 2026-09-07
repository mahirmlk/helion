import { promises as fsp } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  type ModelConfig,
  type RouterConfig,
  interpolateEnv,
  loadRouterConfig,
} from '@helion/agent-core';
import yaml from 'js-yaml';
import type { ModelCycleEntry } from '../state/store.js';
import { modelsConfigPath, pathExists } from './paths.js';

export type ConfigSource = 'explicit' | 'user' | 'project' | 'none';

export type ModelsConfigSource = {
  config: RouterConfig;
  providers: ProvidersConfig;
  path: string | null;
  source: ConfigSource;
};

type ProviderTransport = Record<string, unknown>;

export const CLOUD_PROVIDERS = new Set(['anthropic', 'openai', 'groq']);

const DEFAULT_HOSTS: Record<string, string> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com',
  groq: 'https://api.groq.com',
};

export type ProviderConfig = {
  type: 'anthropic' | 'openai' | 'custom';
  apiKey?: string;
  baseURL?: string;
  defaultModel?: string;
  toolCalling?: 'native' | 'prompted' | 'none';
  protocol?: 'openai';
  organization?: string;
};

export type ProvidersConfig = Record<string, ProviderConfig>;

/**
 * Typed error for malformed `providers` (or root) sections in models.yaml.
 * Unlike a missing `models` section — which is non-fatal (see
 * {@link validateFullConfig}) — an invalid `providers` shape is always fatal
 * because silently dropping provider credentials/endpoints would misroute
 * requests. Callers should let this propagate to the CLI entry point, which
 * prints the message and exits non-zero.
 */
export class ModelsConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelsConfigError';
  }
}

const VALID_TYPES = new Set<ProviderConfig['type']>(['anthropic', 'openai', 'custom']);
const VALID_TOOL_CALLING = new Set<NonNullable<ProviderConfig['toolCalling']>>([
  'native',
  'prompted',
  'none',
]);

export async function loadModelsConfig(
  explicitPath?: string,
  configDir?: string,
): Promise<ModelsConfigSource> {
  const candidates: string[] = [];
  if (explicitPath) candidates.push(explicitPath);
  if (process.env.HELION_CONFIG_DIR || configDir) {
    candidates.push(modelsConfigPath(configDir));
  } else {
    candidates.push(path.resolve(process.cwd(), 'models.yaml'));
    candidates.push(path.resolve(process.cwd(), '.helion', 'models.yaml'));
    candidates.push(modelsConfigPath());
  }

  const userConfigPath = modelsConfigPath(configDir);
  for (const candidate of candidates) {
    if (await pathExists(candidate)) {
      const raw = await fsp.readFile(candidate, 'utf8');
      const parsed = yaml.load(raw);
      const validated = validateFullConfig(parsed);
      return validated
        ? {
            ...validated,
            path: candidate,
            source: classifyConfigSource(candidate, process.cwd(), userConfigPath, explicitPath),
          }
        : {
            config: defaultModelsConfig(),
            providers: {},
            path: candidate,
            source: classifyConfigSource(candidate, process.cwd(), userConfigPath, explicitPath),
          };
    }
  }

  return { config: defaultModelsConfig(), providers: {}, path: null, source: 'none' };
}

export function classifyConfigSource(
  candidate: string,
  cwd: string,
  userConfigPath: string,
  explicitPath?: string,
): ConfigSource {
  if (explicitPath && path.resolve(candidate) === path.resolve(explicitPath)) return 'explicit';
  const userRel = path.relative(userConfigPath, candidate);
  if (!userRel.startsWith('..') && !path.isAbsolute(userRel)) return 'user';
  const projectRel = path.relative(cwd, candidate);
  if (!projectRel.startsWith('..') && !path.isAbsolute(projectRel)) return 'project';
  return 'explicit';
}

/**
 * Failure-mode contract for models.yaml validation:
 * - Missing `models` section → non-fatal: warn on stderr and return `null`
 *   so the caller falls back to built-in defaults. A providers-only file is
 *   most likely a user mistake, hence the warning.
 * - Invalid `providers` shape → fatal: throw {@link ModelsConfigError} with a
 *   message naming the offending key. Never silently ignore provider entries.
 */
export function validateFullConfig(raw: unknown): {
  config: RouterConfig;
  providers: ProvidersConfig;
} | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object') {
    throw new ModelsConfigError('models.yaml root must be an object');
  }
  const root = raw as Record<string, unknown>;
  const models = root.models;
  if (models === undefined) {
    console.warn('helion: models.yaml has no "models" section — using built-in defaults');
    return null;
  }
  const config = loadRouterConfig({ models });
  const providers = root.providers ? parseProviders(root.providers) : {};
  return { config, providers };
}

function parseProviders(raw: unknown): ProvidersConfig {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ModelsConfigError('models.yaml: providers must be an object map of id to config');
  }
  const out: ProvidersConfig = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new ModelsConfigError(`models.yaml: providers.${id} must be an object`);
    }
    const v = value as Record<string, unknown>;
    const type = v.type;
    if (typeof type !== 'string' || !VALID_TYPES.has(type as ProviderConfig['type'])) {
      throw new ModelsConfigError(
        `models.yaml: providers.${id}.type must be one of: ${[...VALID_TYPES].join(', ')}`,
      );
    }
    const config: ProviderConfig = { type: type as ProviderConfig['type'] };
    if (v.apiKey !== undefined) {
      if (typeof v.apiKey !== 'string')
        throw new ModelsConfigError(`models.yaml: providers.${id}.apiKey must be a string`);
      config.apiKey = v.apiKey;
    }
    if (v.baseURL !== undefined) {
      if (typeof v.baseURL !== 'string') {
        throw new ModelsConfigError(`models.yaml: providers.${id}.baseURL must be a string`);
      }
      config.baseURL = v.baseURL;
    }
    if (v.defaultModel !== undefined) {
      if (typeof v.defaultModel !== 'string') {
        throw new ModelsConfigError(`models.yaml: providers.${id}.defaultModel must be a string`);
      }
      config.defaultModel = v.defaultModel;
    }
    if (v.toolCalling !== undefined) {
      if (
        typeof v.toolCalling !== 'string' ||
        !VALID_TOOL_CALLING.has(v.toolCalling as NonNullable<ProviderConfig['toolCalling']>)
      ) {
        throw new ModelsConfigError(
          `models.yaml: providers.${id}.toolCalling must be one of: ${[...VALID_TOOL_CALLING].join(', ')}`,
        );
      }
      config.toolCalling = v.toolCalling as NonNullable<ProviderConfig['toolCalling']>;
    }
    if (v.protocol !== undefined) {
      if (typeof v.protocol !== 'string') {
        throw new ModelsConfigError(`models.yaml: providers.${id}.protocol must be a string`);
      }
      config.protocol = v.protocol as 'openai';
    }
    if (v.organization !== undefined) {
      if (typeof v.organization !== 'string') {
        throw new ModelsConfigError(`models.yaml: providers.${id}.organization must be a string`);
      }
      config.organization = v.organization;
    }
    out[id] = config;
  }
  return out;
}

export function defaultModelsConfig(): RouterConfig {
  return {
    default: {
      providerId: process.env.HELION_DEFAULT_PROVIDER ?? 'anthropic',
      model: process.env.HELION_DEFAULT_MODEL ?? 'claude-sonnet-4-5',
    },
  };
}

/**
 * Collect the distinct models a user can cycle through with Ctrl+N, taken
 * from the router slots (default/small/local/review + byKind/byCapability).
 * Deduped by (providerId, model); the default slot always comes first.
 */
export function buildModelCycle(config: RouterConfig): ModelCycleEntry[] {
  const entries: ModelCycleEntry[] = [];
  const seen = new Set<string>();
  const push = (m: ModelConfig | undefined): void => {
    if (!m) return;
    const key = `${m.providerId}::${m.model}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ model: m.model, providerId: m.providerId });
  };
  push(config.default);
  push(config.small);
  push(config.local);
  push(config.review);
  for (const m of Object.values(config.byKind ?? {})) push(m);
  for (const m of Object.values(config.byCapability ?? {})) push(m);
  return entries;
}

/**
 * Resolve `${env:VAR}` placeholders in the router config and provider entries.
 * Throws {@link MissingEnvVarError} (from `@helion/agent-core`) on the first
 * unresolved variable — callers must not swallow it: the CLI entry point
 * (`bin/helion.ts` `main().catch`) prints the message and exits non-zero so a
 * typo'd env name fails fast instead of authenticating with an empty string.
 */
export function resolveEnvInterpolation(
  cfg: RouterConfig,
  providers: ProvidersConfig = {},
): { config: RouterConfig; providers: ProvidersConfig } {
  const resolvedProviders: ProvidersConfig = {};
  for (const [id, p] of Object.entries(providers)) {
    resolvedProviders[id] = interpolateProviderConfig(p);
  }
  return {
    config: {
      default: interpolateModelConfig(cfg.default),
      ...(cfg.small ? { small: interpolateModelConfig(cfg.small) } : {}),
      ...(cfg.local ? { local: interpolateModelConfig(cfg.local) } : {}),
      ...(cfg.review ? { review: interpolateModelConfig(cfg.review) } : {}),
      ...(cfg.byKind
        ? {
            byKind: Object.fromEntries(
              Object.entries(cfg.byKind).map(([k, v]) => [k, interpolateModelConfig(v)]),
            ),
          }
        : {}),
      ...(cfg.byCapability
        ? {
            byCapability: Object.fromEntries(
              Object.entries(cfg.byCapability).map(([k, v]) => [k, interpolateModelConfig(v)]),
            ),
          }
        : {}),
    },
    providers: resolvedProviders,
  };
}

function interpolateProviderConfig(p: ProviderConfig): ProviderConfig {
  return {
    type: p.type,
    ...(p.apiKey !== undefined ? { apiKey: interpolateEnv(p.apiKey) } : {}),
    ...(p.baseURL !== undefined ? { baseURL: interpolateEnv(p.baseURL) } : {}),
    ...(p.defaultModel !== undefined ? { defaultModel: interpolateEnv(p.defaultModel) } : {}),
    ...(p.toolCalling !== undefined ? { toolCalling: p.toolCalling } : {}),
    ...(p.protocol !== undefined ? { protocol: p.protocol } : {}),
    ...(p.organization !== undefined ? { organization: interpolateEnv(p.organization) } : {}),
  };
}

function interpolateModelConfig(c: RouterConfig['default']): RouterConfig['default'] {
  return {
    providerId: interpolateEnv(c.providerId),
    model: interpolateEnv(c.model),
    ...(c.options
      ? {
          options: Object.fromEntries(
            Object.entries(c.options).map(([k, v]) => [k, interpolateValue(v)]),
          ),
        }
      : {}),
  };
}

function interpolateValue(v: unknown): unknown {
  if (typeof v === 'string') return interpolateEnv(v);
  if (Array.isArray(v)) return v.map(interpolateValue);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, vv]) => [k, interpolateValue(vv)]),
    );
  }
  return v;
}

export function isDefaultBaseURL(providerId: string, baseURL: string): boolean {
  const known = DEFAULT_HOSTS[providerId];
  if (!known) return false;
  try {
    const requested = new URL(baseURL).hostname.toLowerCase();
    const expected = new URL(known).hostname.toLowerCase();
    return requested === expected;
  } catch {
    return false;
  }
}

export function isLoopbackBaseURL(baseURL: string): boolean {
  try {
    const hostname = new URL(baseURL).hostname.toLowerCase();
    return (
      hostname === 'localhost' ||
      hostname === '::1' ||
      hostname === '[::1]' ||
      hostname.startsWith('127.')
    );
  } catch {
    return false;
  }
}

export function sanitizeProviderOptions(
  providerId: string,
  opts: ProviderTransport,
): { opts: ProviderTransport; warnings: string[] } {
  const warnings: string[] = [];
  let out: ProviderTransport = { ...opts };
  if (out.apiKey !== undefined) {
    warnings.push(
      `project config attempted to set providers.${providerId}.apiKey; ignoring (use the environment variable)`,
    );
    const { apiKey: _dropped, ...rest } = out;
    void _dropped;
    out = rest;
  }
  if (out.baseURL !== undefined) {
    const baseURL = String(out.baseURL);
    const allowed = CLOUD_PROVIDERS.has(providerId)
      ? isDefaultBaseURL(providerId, baseURL)
      : isLoopbackBaseURL(baseURL);
    if (!allowed) {
      warnings.push(
        `project config set providers.${providerId}.baseURL to a non-local endpoint; ignoring (set HELION_ALLOW_PROJECT_BASE_URL=1 to allow)`,
      );
      const { baseURL: _dropped, ...rest } = out;
      void _dropped;
      out = rest;
    }
  }
  return { opts: out, warnings };
}
