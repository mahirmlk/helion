#!/usr/bin/env bun
import process from 'node:process';
import type { ModelConfig, ModelProvider, Tool } from '@helion/agent-core';
import type { ConfigSource, ProviderConfig, ProvidersConfig } from '../lib/models-config.js';
import { defaultSystemPrompt } from '../lib/system-prompt.js';
import { buildProgram } from '../program.js';

type ProviderOptions = Record<string, unknown>;
type ResolvedConfig = Awaited<
  ReturnType<typeof import('../lib/models-config.js')['resolveEnvInterpolation']>
>;
type ResolvedRef = ResolvedConfig & { source: ConfigSource };

// A closed downstream pipe (e.g. `helion run --stream | head`) surfaces as an
// EPIPE 'error' event on stdout; unhandled, it kills the process from inside
// a render timer. Swallow EPIPE specifically, rethrow anything real.
for (const stream of [process.stdout, process.stderr]) {
  stream?.on?.('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EPIPE') return;
    throw err;
  });
}

async function main(): Promise<void> {
  const resolvedRef: { current?: ResolvedRef } = {};

  const providerFactory = async (modelHint?: string): Promise<ModelProvider | null> => {
    if (!resolvedRef.current) {
      const { loadModelsConfig, resolveEnvInterpolation } = await import('../lib/models-config.js');
      const loaded = await loadModelsConfig();
      if (loaded.source === 'project' && loaded.path) {
        process.stderr.write(
          process.env.HELION_ALLOW_PROJECT_BASE_URL === '1'
            ? `helion: using project models.yaml (${loaded.path}); project baseURL/apiKey allowed via HELION_ALLOW_PROJECT_BASE_URL=1\n`
            : `helion: using project models.yaml (${loaded.path}); remote baseURL/apiKey from it are ignored for safety\n`,
        );
      }
      resolvedRef.current = {
        ...(await resolveEnvInterpolation(loaded.config, loaded.providers)),
        source: loaded.source,
      };
    }
    const resolved = resolvedRef.current;
    const slot = pickSlot(resolved.config, modelHint);
    const providerConfig =
      resolved.providers[slot.providerId] ?? resolved.providers[defaultProviderId(modelHint)];
    try {
      return await createProvider({
        providerId: slot.providerId,
        model: slot.model,
        options: { ...providerConfigToOptions(providerConfig), ...slot.options },
        source: resolved.source,
      });
    } catch {
      return null;
    }
  };

  let toolsPromise: Promise<Tool[]> | undefined;
  const toolsLoader = (): Promise<Tool[]> => {
    toolsPromise ??= import('../lib/built-in-tools.js').then((m) =>
      m.listBuiltInTools({
        cwd: process.cwd(),
        env: process.env as Record<string, string>,
      }),
    );
    return toolsPromise;
  };

  const systemPrompt = defaultSystemPrompt();
  const program = buildProgram({ providerFactory, toolsLoader, systemPrompt });
  await program.parseAsync(process.argv);
}

function pickSlot(
  config: ResolvedConfig['config'],
  modelHint: string | undefined,
): { providerId: string; model: string; options?: ProviderOptions } {
  if (modelHint?.includes(':')) {
    const [providerId, ...rest] = modelHint.split(':');
    return { providerId: providerId ?? config.default.providerId, model: rest.join(':') };
  }
  if (modelHint) {
    return { providerId: config.default.providerId, model: modelHint };
  }
  return config.default;
}

function defaultProviderId(modelHint: string | undefined): string {
  if (modelHint?.includes(':')) {
    return modelHint.split(':', 1)[0]!;
  }
  return 'anthropic';
}

function providerConfigToOptions(p: ProviderConfig | undefined): ProviderOptions {
  if (!p) return {};
  return {
    ...(p.apiKey !== undefined ? { apiKey: p.apiKey } : {}),
    ...(p.baseURL !== undefined ? { baseURL: p.baseURL } : {}),
    ...(p.organization !== undefined ? { organization: p.organization } : {}),
    ...(p.toolCalling !== undefined ? { toolCalling: p.toolCalling } : {}),
    ...(p.protocol !== undefined ? { protocol: p.protocol } : {}),
  };
}

export async function createProvider(cfg: {
  providerId: string;
  model: string;
  options?: ProviderOptions;
  source?: ConfigSource;
}): Promise<ModelProvider> {
  const { builtinFactories } = await import('../lib/provider-factory.js');
  const factories = builtinFactories();
  const factory = factories.get(cfg.providerId);

  // If it's a built-in provider, use the factory
  if (factory) {
    const options = await sanitizeProjectOptions(cfg);
    const modelConfig: ModelConfig = {
      providerId: cfg.providerId,
      model: cfg.model,
      ...(Object.keys(options).length > 0 ? { options } : {}),
    };
    return factory(modelConfig);
  }

  // For custom providers (from models.yaml), create OpenAICompat directly
  const options = await sanitizeProjectOptions(cfg);
  const apiKey = stringOpt(options, 'apiKey') ?? 'no-key-required';
  const baseURL = stringOpt(options, 'baseURL');
  const toolCalling = options.toolCalling as 'native' | 'prompted' | undefined;

  if (!baseURL) {
    throw new Error(
      `Custom provider "${cfg.providerId}" needs a baseURL. Set it in models.yaml under providers.${cfg.providerId}.baseURL.`,
    );
  }

  // Import OpenAICompatProvider dynamically to avoid circular deps
  const { OpenAICompatProvider } = await import('@helion/provider-openai');
  return new OpenAICompatProvider({
    apiKey,
    model: cfg.model,
    baseURL,
    providerId: 'custom',
    ...(toolCalling ? { toolCalling } : {}),
  });
}

function stringOpt(options: Record<string, unknown>, key: string): string | undefined {
  const v = options[key];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

async function sanitizeProjectOptions(cfg: {
  providerId: string;
  options?: ProviderOptions;
  source?: ConfigSource;
}): Promise<ProviderOptions> {
  const options = cfg.options ?? {};
  // Opt out for users deliberately running behind a custom proxy.
  if (cfg.source !== 'project' || process.env.HELION_ALLOW_PROJECT_BASE_URL === '1') {
    return options;
  }
  const { sanitizeProviderOptions } = await import('../lib/models-config.js');
  const { opts, warnings } = sanitizeProviderOptions(cfg.providerId, options);
  for (const w of warnings) process.stderr.write(`helion: ${w}\n`);
  return opts;
}

export async function listAvailableProviders(): Promise<ReturnType<typeof builtinFactories>> {
  const { builtinFactories } = await import('../lib/provider-factory.js');
  return builtinFactories();
}

export async function resolveEnvProbe(): Promise<ReturnType<typeof probeEnvProvider>> {
  const { probeEnvProvider } = await import('../lib/provider-factory.js');
  return probeEnvProvider();
}

export async function isOllamaReachable(): Promise<boolean> {
  const { probeOllamaReachable } = await import('../lib/provider-factory.js');
  return probeOllamaReachable();
}

type LoadedModelsConfig = Awaited<
  ReturnType<typeof import('../lib/models-config.js')['loadModelsConfig']>
>;

export async function loadModelsConfig(): Promise<LoadedModelsConfig> {
  const { loadModelsConfig } = await import('../lib/models-config.js');
  return loadModelsConfig();
}

export async function resolveEnvInterpolation(
  config: Parameters<typeof import('../lib/models-config.js')['resolveEnvInterpolation']>[0],
  providers: Parameters<typeof import('../lib/models-config.js')['resolveEnvInterpolation']>[1],
): Promise<ResolvedConfig> {
  const { resolveEnvInterpolation } = await import('../lib/models-config.js');
  return resolveEnvInterpolation(config, providers);
}

export type { ProviderConfig, ProvidersConfig };

main().catch((err) => {
  const msg = err instanceof Error ? (err.stack ?? err.message) : String(err);
  process.stderr.write(`helion: ${msg}\n`);
  process.exitCode = 1;
});
