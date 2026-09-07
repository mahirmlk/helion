import type { ModelProvider } from './provider.js';

export type ModelConfig = {
  providerId: string;
  model: string;
  options?: Record<string, unknown>;
};

export type RouterConfig = {
  default: ModelConfig;
  small?: ModelConfig;
  local?: ModelConfig;
  review?: ModelConfig;
  byCapability?: Record<string, ModelConfig>;
  byKind?: Record<string, ModelConfig>;
};

export type AgentTask = {
  kind: string;
  localOnly?: boolean;
  budget?: 'cheap' | 'normal' | 'premium';
  capabilities?: string[];
};

export type ProviderFactory = (config: ModelConfig) => ModelProvider;

export class ModelRouter {
  private readonly registry: ProviderRegistry;
  private readonly config: RouterConfig;

  constructor(registry: ProviderRegistry, config: RouterConfig) {
    this.registry = registry;
    this.config = config;
  }

  pick(task: AgentTask): ModelProvider {
    if (task.localOnly && this.config.local) {
      return this.registry.getOrCreate(this.config.local);
    }
    if (task.budget === 'cheap' && this.config.small) {
      return this.registry.getOrCreate(this.config.small);
    }
    if (task.kind !== 'default') {
      const cfg = this.config.byKind?.[task.kind];
      if (cfg) return this.registry.getOrCreate(cfg);
    }
    if (task.kind === 'review' && this.config.review) {
      return this.registry.getOrCreate(this.config.review);
    }
    for (const cap of task.capabilities ?? []) {
      const cfg = this.config.byCapability?.[cap];
      if (cfg) return this.registry.getOrCreate(cfg);
    }
    return this.registry.getOrCreate(this.config.default);
  }

  getConfig(): RouterConfig {
    return this.config;
  }
}

export class ProviderRegistry {
  private readonly factories = new Map<string, ProviderFactory>();
  private readonly cache = new Map<string, ModelProvider>();
  private providerOverride: ModelProvider | null = null;

  register(providerId: string, factory: ProviderFactory): void {
    this.factories.set(providerId, factory);
  }

  setOverride(provider: ModelProvider | null): void {
    this.providerOverride = provider;
  }

  getOverride(): ModelProvider | null {
    return this.providerOverride;
  }

  getOrCreate(config: ModelConfig): ModelProvider {
    if (this.providerOverride) return this.providerOverride;
    const key = configKey(config);
    const cached = this.cache.get(key);
    if (cached) return cached;
    const factory = this.factories.get(config.providerId);
    if (!factory) {
      throw new Error(`Unknown provider: ${config.providerId}. Register it first.`);
    }
    const provider = factory(config);
    this.cache.set(key, provider);
    return provider;
  }

  has(providerId: string): boolean {
    return this.factories.has(providerId);
  }

  names(): string[] {
    return Array.from(this.factories.keys());
  }

  clearCache(): void {
    this.cache.clear();
  }
}

function configKey(c: ModelConfig): string {
  return `${c.providerId}::${c.model}::${JSON.stringify(c.options ?? {})}`;
}

export function loadRouterConfig(raw: unknown): RouterConfig {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('config root must be an object');
  }
  const r = raw as { models?: Record<string, unknown> };
  if (typeof r.models !== 'object' || r.models === null) {
    throw new Error('config.models is required');
  }
  const m = r.models as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(m)) {
    if (k === 'default' || k === 'small' || k === 'local' || k === 'review') {
      out[k] = parseModelConfig(v, k);
    } else if (k === 'byKind' || k === 'byCapability') {
      out[k] = parseMapConfig(v);
    } else {
      throw new Error(`unknown model slot: ${k}`);
    }
  }
  if (!out.default) {
    throw new Error('models.default is required');
  }
  return out as RouterConfig;
}

function parseModelConfig(v: unknown, slot: string): ModelConfig {
  if (typeof v !== 'object' || v === null) {
    throw new Error(`models.${slot} must be an object`);
  }
  const m = v as { providerId?: unknown; model?: unknown; options?: unknown };
  if (typeof m.providerId !== 'string') {
    throw new Error(`models.${slot}.providerId is required`);
  }
  if (typeof m.model !== 'string') {
    throw new Error(`models.${slot}.model is required`);
  }
  const options: Record<string, unknown> = {};
  if (m.options !== undefined) {
    if (typeof m.options !== 'object' || m.options === null) {
      throw new Error(`models.${slot}.options must be an object`);
    }
    Object.assign(options, m.options as Record<string, unknown>);
  }
  return {
    providerId: m.providerId,
    model: m.model,
    ...(Object.keys(options).length > 0 ? { options } : {}),
  };
}

function parseMapConfig(v: unknown): Record<string, ModelConfig> {
  if (typeof v !== 'object' || v === null) {
    throw new Error('map config must be an object');
  }
  const out: Record<string, ModelConfig> = {};
  for (const [k, v2] of Object.entries(v as Record<string, unknown>)) {
    out[k] = parseModelConfig(v2, k);
  }
  return out;
}

export class MissingEnvVarError extends Error {
  readonly varName: string;
  constructor(varName: string) {
    super(`Missing env var ${varName} in models.yaml interpolation`);
    this.name = 'MissingEnvVarError';
    this.varName = varName;
  }
}

export function interpolateEnv(value: string): string {
  return value.replace(/\$\{env:([A-Z0-9_]+)\}/g, (_, name: string) => {
    const v = process.env[name];
    if (v === undefined) throw new MissingEnvVarError(name);
    return v;
  });
}
