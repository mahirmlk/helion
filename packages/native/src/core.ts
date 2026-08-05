// The NativeCore contract.
//
// This is exactly what the future Rust napi-rs addon will implement
// (native/src/lib.rs). The TypeScript fallback in ./ts-core.ts satisfies the
// same interface, so callers never depend on which backend is loaded.

import type { RankedSymbol, RepoMapOptions, SymbolInfo } from './repomap.js';
import type { TokenizerEncoding } from './tokenizer.js';
import type { ParsedToolCall } from './toolcall.js';

export type NativeBackend = 'rust' | 'ts';

export interface NativeCore {
  readonly backend: NativeBackend;

  // --- Tokenizer (items 1, 15) ---
  countTokens(text: string): number;
  countTokensWithMargin(text: string, marginRatio?: number): number;
  tokenizerEncoding(): TokenizerEncoding;

  // --- Streaming tool-call parsing (item 8) ---
  parseToolCalls(text: string): ParsedToolCall[];
  hasIncompleteToolCall(text: string): boolean;
  stripToolCalls(text: string): string;

  // --- Repo map (item 1) ---
  buildRepoMap(opts: RepoMapOptions): Promise<SymbolInfo[]>;
  extractSymbolsFromFile(file: string): Promise<SymbolInfo[]>;
  rankSymbols(
    symbols: SymbolInfo[],
    relevance?: { recentFiles?: Set<string>; recencyBoost?: Map<string, number> },
    maxEntries?: number,
  ): RankedSymbol[];
  formatRepoMap(symbols: RankedSymbol[]): string;
}

export type { RankedSymbol, RepoMapOptions, SymbolInfo } from './repomap.js';
export type { ParsedToolCall } from './toolcall.js';
export type { TokenizerEncoding } from './tokenizer.js';
