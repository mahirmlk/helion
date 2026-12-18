export type ModelPricing = {
  inputUsdPer1M: number;
  outputUsdPer1M: number;
  cacheReadUsdPer1M?: number;
  cacheWriteUsdPer1M?: number;
};

export const MODEL_PRICING: Record<string, ModelPricing> = {
  'claude-sonnet-4-5': {
    inputUsdPer1M: 3,
    outputUsdPer1M: 15,
    cacheReadUsdPer1M: 0.3,
    cacheWriteUsdPer1M: 3.75,
  },
  'claude-3-5-sonnet-20241022': { inputUsdPer1M: 3, outputUsdPer1M: 15 },
  'claude-3-5-sonnet-latest': { inputUsdPer1M: 3, outputUsdPer1M: 15 },
  'gpt-4o': { inputUsdPer1M: 2.5, outputUsdPer1M: 10 },
  'gpt-4o-mini': { inputUsdPer1M: 0.15, outputUsdPer1M: 0.6 },
  o1: { inputUsdPer1M: 15, outputUsdPer1M: 60 },
  'llama-3.1-70b-versatile': { inputUsdPer1M: 0.59, outputUsdPer1M: 0.79 },
  'llama-3.1-8b-instant': { inputUsdPer1M: 0.05, outputUsdPer1M: 0.08 },
  'mixtral-8x7b-32768': { inputUsdPer1M: 0.24, outputUsdPer1M: 0.24 },
};

export function pricingFor(model: string): ModelPricing {
  return MODEL_PRICING[model] ?? { inputUsdPer1M: 0, outputUsdPer1M: 0 };
}

export function hasPricing(model: string): boolean {
  return Object.hasOwn(MODEL_PRICING, model);
}

/**
 * Default runaway guard for models without pricing data (custom, Ollama,
 * vLLM): a USD budget can never fire when cost computes as $0, so a token
 * ceiling bounds the burn instead. 50M tokens is far beyond any legitimate
 * single session — it exists to stop infinite loops, not to quota real work.
 */
export const DEFAULT_BUDGET_TOKENS = 50_000_000;

export function costFor(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cache?: { readInputTokens?: number; creationInputTokens?: number },
): number {
  const p = pricingFor(model);
  const cacheRead = cache?.readInputTokens ?? 0;
  const cacheWrite = cache?.creationInputTokens ?? 0;
  // inputTokens is the provider's uncached input count; cache token counts
  // are reported separately (as in Anthropic's usage contract).
  const inCost = (inputTokens / 1_000_000) * p.inputUsdPer1M;
  const outCost = (outputTokens / 1_000_000) * p.outputUsdPer1M;
  const readCost = (cacheRead / 1_000_000) * (p.cacheReadUsdPer1M ?? 0);
  const writeCost = (cacheWrite / 1_000_000) * (p.cacheWriteUsdPer1M ?? 0);
  return inCost + outCost + readCost + writeCost;
}

export class UsageTracker {
  private totalInputTokens = 0;
  private totalOutputTokens = 0;
  private totalCacheReadTokens = 0;
  private totalCacheCreationTokens = 0;
  private totalCostUsd = 0;
  private readonly model: string;
  private readonly budgetUsd: number | undefined;
  private readonly budgetTokens: number | undefined;
  private readonly onExceed: (() => void) | undefined;

  constructor(
    opts: {
      model?: string;
      budgetUsd?: number;
      /** Total in+out token ceiling; 0 disables. */
      budgetTokens?: number;
      onExceed?: () => void;
    } = {},
  ) {
    this.model = opts.model ?? 'unknown';
    this.budgetUsd = opts.budgetUsd;
    this.budgetTokens = opts.budgetTokens;
    this.onExceed = opts.onExceed;
  }

  record(
    inputTokens: number,
    outputTokens: number,
    cache?: { readInputTokens?: number; creationInputTokens?: number },
  ): { costUsd: number; total: number } {
    const cacheRead = cache?.readInputTokens ?? 0;
    const cacheCreation = cache?.creationInputTokens ?? 0;
    this.totalInputTokens += inputTokens + cacheRead + cacheCreation;
    this.totalOutputTokens += outputTokens;
    this.totalCacheReadTokens += cacheRead;
    this.totalCacheCreationTokens += cacheCreation;
    const cost = costFor(this.model, inputTokens, outputTokens, {
      readInputTokens: cacheRead,
      creationInputTokens: cacheCreation,
    });
    this.totalCostUsd += cost;
    if (this.onExceed && this.exceeded()) {
      this.onExceed();
    }
    return { costUsd: cost, total: this.totalCostUsd };
  }

  private exceeded(): boolean {
    if (this.budgetUsd !== undefined && this.totalCostUsd > this.budgetUsd) return true;
    return this.tokenBudgetExceeded(0, 0);
  }

  private tokenBudgetExceeded(
    nextInput: number,
    nextOutput: number,
    cache?: { readInputTokens?: number; creationInputTokens?: number },
  ): boolean {
    if (this.budgetTokens === undefined || this.budgetTokens <= 0) return false;
    return (
      this.totalInputTokens +
        this.totalOutputTokens +
        nextInput +
        nextOutput +
        (cache?.readInputTokens ?? 0) +
        (cache?.creationInputTokens ?? 0) >
      this.budgetTokens
    );
  }

  wouldExceedBudget(
    nextInput: number,
    nextOutput: number,
    cache?: { readInputTokens?: number; creationInputTokens?: number },
  ): boolean {
    if (this.budgetUsd !== undefined) {
      const next = this.totalCostUsd + costFor(this.model, nextInput, nextOutput, cache);
      if (next > this.budgetUsd) return true;
    }
    return this.tokenBudgetExceeded(nextInput, nextOutput, cache);
  }

  snapshot(): {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheCreationTokens: number;
    costUsd: number;
  } {
    return {
      inputTokens: this.totalInputTokens,
      outputTokens: this.totalOutputTokens,
      cacheReadTokens: this.totalCacheReadTokens,
      cacheCreationTokens: this.totalCacheCreationTokens,
      costUsd: this.totalCostUsd,
    };
  }
}
