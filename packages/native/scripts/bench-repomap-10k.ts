#!/usr/bin/env bun
// 10k-file repo-map benchmark (IMP-036).
//
// The repo map is built at session start, so its cost is on the critical path.
// This script generates a synthetic repository large enough to expose scan and
// parse behaviour that a 120-file micro-benchmark hides, then reports cold
// (no cache) and warm (mtime cache) latency with p50/p95.
//
// Usage:
//   bun run bench:repomap-10k [--files 10000] [--runs 5]

import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parsePositiveSafeInteger } from '../../../scripts/lib/numeric-args.mjs';
import { buildRepoMap, formatRepoMap, rankSymbols } from '../src/index.ts';

const args = process.argv.slice(2);
let files = 10_000;
let runs = 5;
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--files' || arg === '--runs') {
    const label = arg;
    try {
      const value = parsePositiveSafeInteger(args[++i] ?? '', label);
      if (label === '--files') files = value;
      else runs = value;
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(2);
    }
  } else if (arg === '--help' || arg === '-h') {
    console.warn('Usage: bun run bench:repomap-10k [--files 10000] [--runs 5]');
    process.exit(0);
  } else {
    console.error(`unknown arg: ${arg}`);
    process.exit(2);
  }
}
const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-repomap-bench-'));
const cacheDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-repomap-bench-cache-'));
const dirs = 100;
try {
  for (let d = 0; d < dirs; d++) {
    await fsp.mkdir(path.join(root, `pkg_${d}`), { recursive: true });
  }

  // Write in batches: 10k simultaneous writes exhaust file handles on Windows.
  for (let start = 0; start < files; start += 200) {
    const batch: Promise<void>[] = [];
    for (let i = start; i < Math.min(files, start + 200); i++) {
      const dir = i % dirs;
      const body = [
        `export interface T_${i} { id: ${i}; }`,
        `export class C_${i} { run(): number { return ${i}; } }`,
        `export function fn_${i}(value: number): number { return value + ${i}; }`,
        `export const VALUE_${i} = ${i};`,
      ].join('\n');
      batch.push(fsp.writeFile(path.join(root, `pkg_${dir}`, `mod_${i}.ts`), body));
    }
    await Promise.all(batch);
  }

  const cold: number[] = [];
  let symbols = 0;
  let formattedBytes = 0;
  for (let i = 0; i < runs; i++) {
    const started = performance.now();
    const result = await buildRepoMap({ root, useCache: false, maxEntries: 200, cacheDir });
    cold.push(performance.now() - started);
    if (i === 0) {
      symbols = result.length;
      formattedBytes = Buffer.byteLength(formatRepoMap(rankSymbols(result)), 'utf8');
    }
  }

  // Build the cache once, then measure the cached path.
  await buildRepoMap({ root, maxEntries: 200, cacheDir });
  const warm: number[] = [];
  for (let i = 0; i < runs; i++) {
    const started = performance.now();
    await buildRepoMap({ root, maxEntries: 200, cacheDir });
    warm.push(performance.now() - started);
  }

  const row = {
    name: 'repo-map',
    workload: `${files}-files`,
    files,
    runs,
    symbols,
    formattedBytes,
    cold: summarise(cold),
    warm: summarise(warm),
  };
  console.warn(
    `repo-map ${files} files: cold p50=${row.cold.p50Ms}ms p95=${row.cold.p95Ms}ms · ` +
      `warm p50=${row.warm.p50Ms}ms p95=${row.warm.p95Ms}ms · ` +
      `${symbols} symbols, ${formattedBytes} bytes`,
  );
  console.warn(JSON.stringify(row, null, 2));
} finally {
  await fsp.rm(root, { recursive: true, force: true });
  await fsp.rm(cacheDir, { recursive: true, force: true });
}

function summarise(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    minMs: round(sorted[0] ?? 0),
    p50Ms: round(percentile(sorted, 50)),
    p95Ms: round(percentile(sorted, 95)),
    maxMs: round(sorted[sorted.length - 1] ?? 0),
    avgMs: round(sorted.reduce((sum, value) => sum + value, 0) / Math.max(1, sorted.length)),
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((Math.min(100, Math.max(0, p)) / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))] ?? 0;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
