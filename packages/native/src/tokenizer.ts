// Unicode-aware token counting.
//
// The legacy heuristic `ceil(chars / 4)` is wrong for non-Latin text: CJK and
// emoji carry far more information per character and cost more tokens in every
// provider tokenizer. This module counts ASCII runs at ~4 chars/token and each
// non-ASCII codepoint at ~1 token, which tracks tiktoken/cl100k behavior much
// more closely. It is the TypeScript fallback for the future Rust core; the
// `NativeTokenizer` interface below is exactly what the napi-rs addon will
// implement.

import { encode as encodeCl100k } from 'gpt-tokenizer/encoding/cl100k_base';
import { encode as encodeO200k } from 'gpt-tokenizer/encoding/o200k_base';

const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/;
const HIGH_SURROGATE_RE = /[\ud800-\udbff]/;

export type TokenizerEncoding = 'cl100k' | 'o200k' | 'heuristic';

export interface NativeTokenizer {
  count(text: string): number;
  countWithMargin(text: string, marginRatio?: number): number;
  encoding(): TokenizerEncoding;
}

export class UnicodeTokenizer implements NativeTokenizer {
  private readonly encodingName: TokenizerEncoding;

  constructor(encoding: TokenizerEncoding = 'heuristic') {
    this.encodingName = encoding;
  }

  count(text: string): number {
    if (text.length === 0) return 0;
    let tokens = 0;
    let asciiRun = 0;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code < 0x80) {
        asciiRun += 1;
        continue;
      }
      // Flush the accumulated ASCII run.
      tokens += Math.ceil(asciiRun / 4);
      asciiRun = 0;
      // A high surrogate is always followed by a low surrogate; count the pair
      // (e.g. emoji) as one token.
      if (HIGH_SURROGATE_RE.test(text[i] ?? '')) {
        i += 1;
        tokens += 1;
        continue;
      }
      const ch = text[i] ?? '';
      if (CJK_RE.test(ch)) {
        tokens += 1;
      } else {
        // Latin-1 / Cyrillic / Greek etc. — roughly 2 chars per token.
        tokens += 0.5;
      }
    }
    tokens += Math.ceil(asciiRun / 4);
    return Math.max(1, Math.ceil(tokens));
  }

  countWithMargin(text: string, marginRatio = 0.05): number {
    return Math.ceil(this.count(text) * (1 + marginRatio));
  }

  encoding(): TokenizerEncoding {
    return this.encodingName;
  }
}

/**
 * Accurate tokenizer backed by the real OpenAI cl100k/o200k BPE vocabularies
 * (SCALING item 15). `encode()` from `gpt-tokenizer` is a faithful, bundled
 * port of tiktoken's cl100k_base / o200k_base encodings — no external data
 * files, so it works offline and bundles cleanly into the compiled CLI binary.
 */
export class BpeTokenizer implements NativeTokenizer {
  private readonly encodingName: 'cl100k' | 'o200k';

  constructor(encoding: 'cl100k' | 'o200k' = 'cl100k') {
    this.encodingName = encoding;
  }

  count(text: string): number {
    if (text.length === 0) return 0;
    const encode = this.encodingName === 'cl100k' ? encodeCl100k : encodeO200k;
    return encode(text).length;
  }

  countWithMargin(text: string, marginRatio = 0.05): number {
    return Math.ceil(this.count(text) * (1 + marginRatio));
  }

  encoding(): TokenizerEncoding {
    return this.encodingName;
  }
}

/**
 * Pick a tokenizer for a given encoding name. `cl100k`/`o200k` use the real
 * BPE vocab; `heuristic` keeps the fast Unicode fallback.
 */
export function createTokenizer(encoding: TokenizerEncoding = 'heuristic'): NativeTokenizer {
  if (encoding === 'heuristic') return new UnicodeTokenizer('heuristic');
  return new BpeTokenizer(encoding);
}

export class CachedTokenizer implements NativeTokenizer {
  private readonly cache = new Map<string, number>();
  private readonly maxEntries: number;

  constructor(
    private readonly inner: NativeTokenizer,
    maxEntries = 10_000,
  ) {
    this.maxEntries = maxEntries;
  }

  count(text: string): number {
    const cached = this.cache.get(text);
    if (cached !== undefined) return cached;
    if (this.cache.size >= this.maxEntries) this.cache.clear();
    const n = this.inner.count(text);
    this.cache.set(text, n);
    return n;
  }

  countWithMargin(text: string, marginRatio = 0.05): number {
    return Math.ceil(this.count(text) * (1 + marginRatio));
  }

  encoding(): TokenizerEncoding {
    return this.inner.encoding();
  }

  clearCache(): void {
    this.cache.clear();
  }
}

/** Count tokens for a single role+content pair, the way context assembly does. */
export function countMessageTokens(
  tokenizer: NativeTokenizer,
  role: string,
  content: string,
): number {
  return tokenizer.count(`${role}\n${content}\n`);
}

/** Estimate tokens for a whole array of { role, content } pairs. */
export function countMessages(
  tokenizer: NativeTokenizer,
  messages: ReadonlyArray<{ role: string; content: string }>,
): number {
  let total = 0;
  for (const m of messages) total += countMessageTokens(tokenizer, m.role, m.content);
  return total;
}

/**
 * Safety-margin wrapper: count toward 95% of the real window so we never
 * overflow the provider's context limit (item 15). `wouldExceed(maxTokens)`
 * returns true when the counted estimate crosses `maxTokens * marginRatio`.
 */
export function wouldExceedMaxTokens(
  tokenizer: NativeTokenizer,
  text: string,
  maxTokens: number,
  marginRatio = 0.05,
): boolean {
  return tokenizer.countWithMargin(text, marginRatio) > maxTokens;
}
