import type { ModelConfig, ModelProvider } from '@helion/agent-core';

export type ProviderFactoryEntry = {
  id: string;
  description: string;
  envVars: string[];
  defaultBaseURL?: string;
};

export const BUILTIN_PROVIDERS: ProviderFactoryEntry[] = [
  {
    id: 'anthropic',
    description: 'Anthropic Claude (claude-sonnet-4-5, claude-3-5-sonnet, etc.)',
    envVars: ['ANTHROPIC_API_KEY'],
  },
  {
    id: 'openai',
    description: 'OpenAI (gpt-4o, gpt-4-turbo, etc.)',
    envVars: ['OPENAI_API_KEY'],
  },
  {
    id: 'groq',
    description: 'Groq (llama-3.1-70b, mixtral, etc.)',
    envVars: ['GROQ_API_KEY'],
    defaultBaseURL: 'https://api.groq.com/openai/v1',
  },
  {
    id: 'ollama',
    description: 'Ollama (local: qwen2.5-coder, llama3, etc.)',
    envVars: ['OLLAMA_HOST'],
    defaultBaseURL: 'http://127.0.0.1:11434/v1',
  },
  {
    id: 'vllm',
    description: 'vLLM (local: any OpenAI-compatible model server)',
    envVars: [],
  },
  {
    id: 'custom',
    description: 'Custom OpenAI-compatible endpoint',
    envVars: [],
  },
];

export type ProviderResolution = {
  providerId: string;
  model: string;
  source: 'flag' | 'config' | 'env-probe' | 'default';
};

export type ProviderFactory = (config: ModelConfig) => Promise<ModelProvider>;

export function builtinFactories(): Map<string, ProviderFactory> {
  const factories = new Map<string, ProviderFactory>();
  factories.set('anthropic', (config) => makeAnthropic(config));
  factories.set('openai', (config) => makeOpenAICompat('openai', config));
  factories.set('groq', (config) => makeOpenAICompat('groq', config));
  factories.set('ollama', (config) => makeOpenAICompat('ollama', config));
  factories.set('vllm', (config) => makeOpenAICompat('vllm', config));
  factories.set('custom', (config) => makeOpenAICompat('custom', config));
  return factories;
}

async function makeAnthropic(config: ModelConfig): Promise<ModelProvider> {
  const { AnthropicProvider } = await import('@helion/provider-anthropic');
  const options = config.options ?? {};
  const apiKey = stringOpt(options, 'apiKey') ?? process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      'Anthropic provider requires ANTHROPIC_API_KEY (or models.default.options.apiKey)',
    );
  }
  const baseURL = stringOpt(options, 'baseURL');
  const maxContextTokens = intOpt(options, 'maxContextTokens');
  return new AnthropicProvider({
    apiKey,
    model: config.model,
    ...(baseURL ? { baseURL } : {}),
    ...(maxContextTokens !== undefined ? { maxContextTokens } : {}),
  });
}

async function makeOpenAICompat(providerId: string, config: ModelConfig): Promise<ModelProvider> {
  const { OpenAICompatProvider } = await import('@helion/provider-openai');
  const options = config.options ?? {};
  const entry = BUILTIN_PROVIDERS.find((p) => p.id === providerId);
  const envVar = entry?.envVars[0];
  const apiKey =
    stringOpt(options, 'apiKey') ?? (envVar ? process.env[envVar] : undefined) ?? 'no-key-required';
  const baseURL =
    stringOpt(options, 'baseURL') ?? entry?.defaultBaseURL ?? defaultBaseURLFor(providerId);
  if (!baseURL) {
    throw new Error(
      `Provider "${providerId}" needs a baseURL. Set it in models.yaml under models.default.options.baseURL, or set the appropriate env var.`,
    );
  }
  const organization = stringOpt(options, 'organization');
  const maxContextTokens = intOpt(options, 'maxContextTokens');
  const toolCalling = readToolCalling(options.toolCalling);
  const reasoning = readReasoning(options.reasoning);
  const provider = new OpenAICompatProvider({
    apiKey,
    model: config.model,
    baseURL,
    providerId: providerId as 'anthropic' | 'openai' | 'groq' | 'ollama' | 'vllm' | 'custom',
    ...(organization !== undefined ? { organization } : {}),
    // The prompted protocol is a wrapper, not a flag: the adapter itself
    // speaks the native protocol only.
    ...(toolCalling !== undefined && toolCalling !== 'prompted' ? { toolCalling } : {}),
    ...(maxContextTokens !== undefined ? { maxContextTokens } : {}),
    ...(reasoning !== undefined ? { reasoning } : {}),
  });
  if (toolCalling === 'prompted') {
    // A model that has to be *asked* for a tool call needs the prompted
    // protocol, not a capability flag. Setting the flag alone left the
    // endpoint sending the tools the model cannot use.
    const { PromptedProvider } = await import('@helion/provider-prompted');
    return new PromptedProvider({ inner: provider });
  }
  return provider;
}

/** The `toolCalling` setting, validated. */
function readToolCalling(value: unknown): 'native' | 'prompted' | 'none' | undefined {
  if (value === undefined) return undefined;
  if (value === 'native' || value === 'prompted' || value === 'none') return value;
  throw new Error(
    `toolCalling must be one of: native, prompted, none (got ${JSON.stringify(value)})`,
  );
}

/**
 * Whether the model is a reasoning model.
 *
 * The provider detects the known families from the model name, but a name
 * is a guess: an endpoint may serve a model under a name that trips the
 * heuristic and still reject `max_completion_tokens`. The setting turns the
 * behaviour off — or on — explicitly.
 */
function readReasoning(value: unknown): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'boolean') return value;
  throw new Error(`reasoning must be true or false (got ${JSON.stringify(value)})`);
}

function defaultBaseURLFor(providerId: string): string | undefined {
  if (providerId === 'openai') return 'https://api.openai.com/v1';
  return undefined;
}

function stringOpt(options: Record<string, unknown>, key: string): string | undefined {
  const v = options[key];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function intOpt(options: Record<string, unknown>, key: string): number | undefined {
  const v = options[key];
  return typeof v === 'number' && Number.isInteger(v) ? v : undefined;
}

export function probeEnvProvider(): ProviderResolution | null {
  if (process.env.ANTHROPIC_API_KEY) {
    return {
      providerId: 'anthropic',
      model: process.env.HELION_DEFAULT_MODEL ?? 'claude-sonnet-4-5',
      source: 'env-probe',
    };
  }
  if (process.env.OPENAI_API_KEY) {
    return {
      providerId: 'openai',
      model: process.env.HELION_DEFAULT_MODEL ?? 'gpt-4o-mini',
      source: 'env-probe',
    };
  }
  if (process.env.GROQ_API_KEY) {
    return {
      providerId: 'groq',
      model: process.env.HELION_DEFAULT_MODEL ?? 'llama-3.1-70b-versatile',
      source: 'env-probe',
    };
  }
  if (process.env.OLLAMA_HOST) {
    return {
      providerId: 'ollama',
      model: process.env.HELION_DEFAULT_MODEL ?? 'qwen2.5-coder:7b',
      source: 'env-probe',
    };
  }
  return null;
}

export async function probeOllamaReachable(): Promise<boolean> {
  const host = process.env.OLLAMA_HOST ?? 'http://127.0.0.1:11434';
  const base = host.replace(/\/v1\/?$/, '');
  try {
    const res = await fetch(`${base}/api/tags`, {
      method: 'GET',
      signal: AbortSignal.timeout(1000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
