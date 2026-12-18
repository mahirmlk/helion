#!/usr/bin/env node
// Input-path latency bench for the TUI budget table (HELION_TUI §332):
// slash menu first list p95 <= 75 ms, selection/filtering p95 <= 33 ms.
// Measures the pure filtering path the keystroke handler runs
// (matchCommands + findCommand + parseCommand over the built-in
// registry): per-open and per-keystroke samples with nearest-rank
// p50/p95. No provider or filesystem work is involved, matching the
// spec's measurement definition. Key-to-paint additionally includes
// the Ink render, which needs a real terminal and is not claimed here.
//
// Usage: node --import tsx scripts/bench-input.mjs [--opens 100] [--moves 500]

import { performance } from 'node:perf_hooks';
import {
  COMMANDS,
  findCommand,
  matchCommands,
  parseCommand,
} from '../packages/cli/src/commands/slash.ts';
import { parsePositiveSafeInteger } from './lib/numeric-args.mjs';

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1];
}

function summarize(name, samplesMs, extra = {}) {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    name,
    reps: sorted.length,
    p50Ms: round2(percentile(sorted, 50)),
    p95Ms: round2(percentile(sorted, 95)),
    minMs: round2(sorted[0] ?? 0),
    maxMs: round2(sorted[sorted.length - 1] ?? 0),
    meanMs: round2(sorted.length ? sum / sorted.length : 0),
    ...extra,
  };
}

function round2(n) {
  return Math.round(n * 1000) / 1000;
}

const args = process.argv.slice(2);
let opens = 100;
let moves = 500;
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--opens' || arg === '--moves') {
    const value = parsePositiveSafeInteger(args[++i] ?? '', arg);
    if (arg === '--opens') opens = value;
    else moves = value;
  } else if (arg === '--help' || arg === '-h') {
    console.warn('Usage: node --import tsx scripts/bench-input.mjs [--opens 100] [--moves 500]');
    process.exit(0);
  } else {
    console.error(`unknown arg: ${arg}`);
    process.exit(2);
  }
}

// Warm JIT on the exact paths measured.
matchCommands('');
findCommand('help');
parseCommand('/help');

const prefixes = ['', 'h', 'he', 'm', 'mo', 's', 'se', 'c', 'co', 'q'];
const openSamples = [];
for (let i = 0; i < opens; i++) {
  const start = performance.now();
  const list = matchCommands(String(prefixes[i % prefixes.length]));
  if (list.length === 0) process.exitCode = 1;
  openSamples.push(performance.now() - start);
}

const moveSamples = [];
for (let i = 0; i < moves; i++) {
  const prefix = String(prefixes[i % prefixes.length]);
  const start = performance.now();
  const list = matchCommands(prefix);
  const first = list[0];
  if (first) findCommand(first.name);
  parseCommand(`/${prefix}status`);
  moveSamples.push(performance.now() - start);
}

const row = {
  name: 'tui-input-path',
  platform: process.platform,
  arch: process.arch,
  runtime: `node ${process.version}`,
  commands: COMMANDS.length,
  firstList: summarize('slash first list (open)', openSamples, { budgetP95Ms: 75 }),
  selection: summarize('slash filter+select (per keystroke)', moveSamples, { budgetP95Ms: 33 }),
};
console.warn(
  `tui input: first-list p50=${row.firstList.p50Ms}ms p95=${row.firstList.p95Ms}ms (budget 75ms) · ` +
    `per-keystroke p50=${row.selection.p50Ms}ms p95=${row.selection.p95Ms}ms (budget 33ms) · ${COMMANDS.length} commands`,
);
console.warn(JSON.stringify(row, null, 2));
