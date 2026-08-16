const MODEL_CONTEXT_WINDOWS: Record<string, number> = {
  // Claude
  'claude-sonnet-4-5': 200_000,
  'claude-sonnet-4-5-20250514': 200_000,
  'claude-sonnet-4-20250514': 200_000,
  'claude-3-5-sonnet-20241022': 200_000,
  'claude-3-5-sonnet-latest': 200_000,
  'claude-3-opus-20240229': 200_000,
  'claude-3-haiku-20240307': 200_000,
  'claude-3-5-haiku-20241022': 200_000,

  // GPT-4o
  'gpt-4o': 128_000,
  'gpt-4o-2024-05-13': 128_000,
  'gpt-4o-2024-08-06': 128_000,
  'gpt-4o-2024-11-20': 128_000,
  'gpt-4o-mini': 128_000,
  'gpt-4o-mini-2024-07-18': 128_000,
  'gpt-4-turbo': 128_000,
  'gpt-4-turbo-2024-04-09': 128_000,
  'gpt-4': 8_192,
  'gpt-4-32k': 32_768,
  'o1': 200_000,
  'o1-2024-12-17': 200_000,
  'o1-mini': 128_000,
  'o1-mini-2024-09-12': 128_000,
  'o1-pro': 200_000,
  'o3': 200_000,
  'o3-mini': 200_000,
  'o3-mini-2025-01-31': 200_000,
  'o4-mini': 200_000,

  // Gemini
  'gemini-2.5-pro': 1_000_000,
  'gemini-2.5-pro-05-06': 1_000_000,
  'gemini-2.5-flash': 1_000_000,
  'gemini-2.0-flash': 1_000_000,
  'gemini-2.0-flash-001': 1_000_000,
  'gemini-1.5-pro': 2_000_000,
  'gemini-1.5-pro-002': 2_000_000,
  'gemini-1.5-flash': 1_000_000,
  'gemini-1.5-flash-002': 1_000_000,

  // DeepSeek
  'deepseek-chat': 64_000,
  'deepseek-coder': 64_000,
  'deepseek-reasoner': 64_000,

  // Qwen
  'qwen-turbo': 131_072,
  'qwen-plus': 131_072,
  'qwen-max': 32_768,
  'qwen-coder-plus': 131_072,

  // Kimi
  'moonshot-v1-8k': 8_192,
  'moonshot-v1-32k': 32_768,
  'moonshot-v1-128k': 131_072,

  // Local / self-hosted defaults
  'llama-3.1-8b': 131_072,
  'llama-3.1-70b': 131_072,
  'llama-3.1-405b': 131_072,
  'mistral-large': 128_000,
  'codestral': 32_768,
};

const DEFAULT_CONTEXT_WINDOW = 200_000;

export function getContextWindow(model: string): number {
  if (MODEL_CONTEXT_WINDOWS[model]) return MODEL_CONTEXT_WINDOWS[model]!;
  const lower = model.toLowerCase();
  for (const [key, value] of Object.entries(MODEL_CONTEXT_WINDOWS)) {
    if (lower.includes(key.toLowerCase())) return value;
  }
  return DEFAULT_CONTEXT_WINDOW;
}

export function contextUsageFraction(usedTokens: number, model: string): number {
  const limit = getContextWindow(model);
  return Math.min(1, usedTokens / limit);
}
