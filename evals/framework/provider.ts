import type { ModelProvider } from '@helion/agent-core';
import { createProvider, loadModelsConfig, resolveEnvInterpolation } from '@helion/cli';
import type { ArtifactProvider } from './types.js';

export type ProviderSelection = {
  provider: ModelProvider;
  info: ArtifactProvider;
};

export type ProviderArgs = {
  /** `provider:model` or a bare model name. */
  model?: string;
  /** Override the configured default provider id. */
  provider?: string;
  /** Explicit models.yaml path. */
  config?: string;
};

export async function buildEvalProvider(args: ProviderArgs = {}): Promise<ProviderSelection> {
  const loaded = await loadModelsConfig(args.config);
  const resolved = await resolveEnvInterpolation(loaded.config, loaded.providers);
  const hint = parseModelHint(args.model, args.provider);
  const providerId = hint.providerId ?? resolved.config.default.providerId;
  const model = hint.model ?? resolved.config.default.model;
  const providerConfig = resolved.providers[providerId];
  const slotOptions = hint.model !== undefined ? {} : (resolved.config.default.options ?? {});
  const options: Record<string, unknown> = {
    ...providerOptions(providerConfig),
    ...slotOptions,
  };

  const provider = await createProvider({
    providerId,
    model,
    ...(Object.keys(options).length > 0 ? { options } : {}),
    source: loaded.source,
  });

  return {
    provider,
    info: {
      id: provider.id,
      model: provider.model,
      capabilities: {
        toolCalling: provider.capabilities.toolCalling,
        streaming: provider.capabilities.streaming,
        maxContextTokens: provider.capabilities.maxContextTokens,
        supportsImages: provider.capabilities.supportsImages,
        supportsPromptCache: provider.capabilities.supportsPromptCache,
      },
      source: loaded.source,
      config_path: loaded.path,
      options: sanitizeOptions(options),
    },
  };
}

export function parseModelHint(
  model: string | undefined,
  provider: string | undefined,
): { providerId?: string; model?: string } {
  if (model === undefined || model.length === 0) {
    return provider !== undefined ? { providerId: provider } : {};
  }
  const separator = model.indexOf(':');
  if (separator > 0) {
    const providerId = model.slice(0, separator);
    const name = model.slice(separator + 1);
    return {
      providerId: provider ?? providerId,
      ...(name.length > 0 ? { model: name } : {}),
    };
  }
  return {
    ...(provider !== undefined ? { providerId: provider } : {}),
    model,
  };
}

function providerOptions(
  config:
    | {
        apiKey?: string;
        baseURL?: string;
        organization?: string;
        toolCalling?: 'native' | 'prompted' | 'none';
        protocol?: 'openai';
      }
    | undefined,
): Record<string, unknown> {
  if (!config) return {};
  return {
    ...(config.apiKey !== undefined ? { apiKey: config.apiKey } : {}),
    ...(config.baseURL !== undefined ? { baseURL: config.baseURL } : {}),
    ...(config.organization !== undefined ? { organization: config.organization } : {}),
    ...(config.toolCalling !== undefined ? { toolCalling: config.toolCalling } : {}),
    ...(config.protocol !== undefined ? { protocol: config.protocol } : {}),
  };
}

/**
 * Keep only non-secret scalar options. `baseURL` is reduced to its origin so a
 * token embedded in a URL cannot end up in a retained artifact.
 */
export function sanitizeOptions(
  options: Record<string, unknown>,
): Record<string, string | number | boolean> {
  const allowed = new Set([
    'baseURL',
    'organization',
    'toolCalling',
    'protocol',
    'maxContextTokens',
    'reasoning',
  ]);
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(options)) {
    if (!allowed.has(key)) continue;
    if (typeof value === 'string') {
      out[key] = key === 'baseURL' ? sanitizeUrl(value) : value;
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      out[key] = value;
    }
  }
  return out;
}

export function sanitizeUrl(value: string): string {
  try {
    const url = new URL(value);
    return url.origin;
  } catch {
    return '[invalid-url]';
  }
}
