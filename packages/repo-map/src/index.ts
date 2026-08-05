// Repo map: ranked symbol overview of the project for the agent's context.
//
// Thin facade over @helion/native's parallel, mtime-cached implementation
// (item 1 of SCALING.md). The public API and types are preserved so existing
// callers and tests keep working; the heavy lifting now runs with bounded
// concurrency and a cache instead of the legacy sequential walk.

import {
  type RankedSymbol as NativeRankedSymbol,
  type RepoMapOptions as NativeRepoMapOptions,
  type SymbolInfo,
  buildRepoMap as nativeBuildRepoMap,
  extractSymbolsFromFile as nativeExtract,
  formatRepoMap as nativeFormat,
  rankSymbols as nativeRank,
} from '@helion/native';

export type SymbolKind =
  | 'function'
  | 'class'
  | 'method'
  | 'const'
  | 'type'
  | 'interface'
  | 'enum'
  | 'variable'
  | 'import'
  | 'export';

export type Symbol = SymbolInfo;

export type RankedSymbol = Symbol & { score: number };

export type RepoMapOptions = {
  root: string;
  maxEntries?: number;
  includeGlobs?: string[];
  excludeDirs?: string[];
};

const DEFAULT_MAX_ENTRIES = 200;

export function extractSymbolsFromFile(file: string): Promise<Symbol[]> {
  return nativeExtract(file);
}

export async function buildRepoMap(opts: RepoMapOptions): Promise<Symbol[]> {
  const nativeOpts: NativeRepoMapOptions = {
    root: opts.root,
    ...(opts.maxEntries !== undefined ? { maxEntries: opts.maxEntries } : {}),
    ...(opts.includeGlobs !== undefined ? { includeGlobs: opts.includeGlobs } : {}),
    ...(opts.excludeDirs !== undefined ? { excludeDirs: opts.excludeDirs } : {}),
  };
  return nativeBuildRepoMap(nativeOpts);
}

export function rankSymbols(
  symbols: Symbol[],
  relevance: { recentFiles?: Set<string>; recencyBoost?: Map<string, number> } = {},
  maxEntries: number = DEFAULT_MAX_ENTRIES,
): RankedSymbol[] {
  return nativeRank(symbols as NativeRankedSymbol[], relevance, maxEntries) as RankedSymbol[];
}

export function formatRepoMap(symbols: RankedSymbol[]): string {
  return nativeFormat(symbols as NativeRankedSymbol[]);
}
