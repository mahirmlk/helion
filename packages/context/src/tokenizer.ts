export interface Tokenizer {
  count(text: string): number;
  countMessages?(messages: ReadonlyArray<{ role: string; content: string }>): number;
}

/**
 * Adapter that wraps a `ModelProvider` as a `Tokenizer`.
 * Delegates to `provider.estimateTokens()` so the context manager uses the
 * same token-counting logic as the provider boundary.
 */
export class ProviderTokenizer implements Tokenizer {
  constructor(
    private readonly provider: { estimateTokens(text: string): number },
  ) {}

  count(text: string): number {
    return this.provider.estimateTokens(text);
  }

  countMessages(messages: ReadonlyArray<{ role: string; content: string }>): number {
    let total = 0;
    for (const m of messages) {
      total += this.count(`${m.role}\n${m.content}\n`);
    }
    return total;
  }
}

export class ApproxTokenizer implements Tokenizer {
  private readonly charsPerToken: number;

  constructor(charsPerToken = 4) {
    this.charsPerToken = charsPerToken;
  }

  count(text: string): number {
    if (text.length === 0) return 0;
    return Math.ceil(text.length / this.charsPerToken);
  }

  countMessages(messages: ReadonlyArray<{ role: string; content: string }>): number {
    let total = 0;
    for (const m of messages) {
      total += this.count(`${m.role}\n${m.content}\n`);
    }
    return total;
  }
}

export class CachingTokenizer implements Tokenizer {
  private readonly cache = new Map<string, number>();
  private readonly maxEntries: number;

  constructor(
    private readonly inner: Tokenizer,
    maxEntries = 10_000,
  ) {
    this.inner = inner;
    this.maxEntries = maxEntries;
  }

  count(text: string): number {
    const cached = this.cache.get(text);
    if (cached !== undefined) return cached;
    if (this.cache.size >= this.maxEntries) {
      this.cache.clear();
    }
    const n = this.inner.count(text);
    this.cache.set(text, n);
    return n;
  }

  clearCache(): void {
    this.cache.clear();
  }
}

export class CompositeTokenizer implements Tokenizer {
  constructor(private readonly children: Tokenizer[]) {}

  count(text: string): number {
    let total = 0;
    for (const c of this.children) total += c.count(text);
    return total;
  }
}
