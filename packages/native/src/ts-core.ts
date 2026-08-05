// TypeScript fallback implementation of NativeCore.
//
// Used when the Rust napi-rs addon is not built (e.g. before `bun run
// build:native`). It is functionally equivalent and optimized enough to be a
// big improvement over the legacy regex/sequential code.

import type { NativeCore } from './core.js';
import {
  type RankedSymbol,
  type RepoMapOptions,
  type SymbolInfo,
  buildRepoMap,
  extractSymbolsFromFile,
  formatRepoMap,
  rankSymbols,
} from './repomap.js';
import { CachedTokenizer, type TokenizerEncoding, UnicodeTokenizer } from './tokenizer.js';
import {
  type ParsedToolCall,
  hasIncompleteToolCall,
  parseToolCalls,
  stripToolCalls,
} from './toolcall.js';

export class TsNativeCore implements NativeCore {
  readonly backend = 'ts' as const;
  private readonly tokenizer: CachedTokenizer;

  constructor() {
    this.tokenizer = new CachedTokenizer(new UnicodeTokenizer());
  }

  countTokens(text: string): number {
    return this.tokenizer.count(text);
  }

  countTokensWithMargin(text: string, marginRatio = 0.05): number {
    return this.tokenizer.countWithMargin(text, marginRatio);
  }

  tokenizerEncoding(): TokenizerEncoding {
    return this.tokenizer.encoding();
  }

  parseToolCalls(text: string): ParsedToolCall[] {
    return parseToolCalls(text);
  }

  hasIncompleteToolCall(text: string): boolean {
    return hasIncompleteToolCall(text);
  }

  stripToolCalls(text: string): string {
    return stripToolCalls(text);
  }

  buildRepoMap(opts: RepoMapOptions): Promise<SymbolInfo[]> {
    return buildRepoMap(opts);
  }

  extractSymbolsFromFile(file: string): Promise<SymbolInfo[]> {
    return extractSymbolsFromFile(file);
  }

  rankSymbols(
    symbols: SymbolInfo[],
    relevance?: { recentFiles?: Set<string>; recencyBoost?: Map<string, number> },
    maxEntries?: number,
  ): RankedSymbol[] {
    return rankSymbols(symbols, relevance, maxEntries);
  }

  formatRepoMap(symbols: RankedSymbol[]): string {
    return formatRepoMap(symbols);
  }
}
