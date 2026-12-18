#!/usr/bin/env bun
// Measure cold-start latency of the compiled Helion binary (SCALING item 2).
//
// Runs each command N times and prints min / p50 / max / avg in ms.
//
// Usage:
//   bun run scripts/bench-cold-start.mjs [--bin <path>] [--runs <n>]

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { platform } from 'node:process';
import { parseRunCount, requireSuccessfulExit } from './lib/cold-start.mjs';

const args = process.argv.slice(2);
let binPath = '';
let runs = 9;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--bin') {
    binPath = resolve(args[++i] ?? '');
  } else if (a === '--runs') {
    try {
      runs = parseRunCount(args[++i] ?? '');
    } catch (error) {
      console.error(`[bench] ${error instanceof Error ? error.message : String(error)}`);
      printHelp();
      process.exit(2);
    }
  } else if (a === '--help' || a === '-h') {
    printHelp();
    process.exit(0);
  } else {
    console.error(`unknown arg: ${a}`);
    printHelp();
    process.exit(2);
  }
}

const repoRoot = resolve(import.meta.dirname, '..');
const defaultBin = join(repoRoot, 'dist', platform === 'win32' ? 'helion.exe' : 'helion');
if (!binPath) {
  binPath = defaultBin;
}
if (!existsSync(binPath)) {
  console.error(`binary not found: ${binPath}`);
  console.error('build it first with: bun run build:cli');
  process.exit(1);
}

// `daemon status` is intentionally omitted because its correct stopped-state
// result is exit 1; benchmarking it would require starting a per-user daemon.
const commands = ['--version', '--help', 'sessions list', 'providers list'];
const benchmarkDataDir = mkdtempSync(join(tmpdir(), 'helion-cold-start-'));
process.on('exit', () => rmSync(benchmarkDataDir, { recursive: true, force: true }));

console.warn(`[bench] binary: ${binPath}`);
console.warn(`[bench] runs per command: ${runs}`);
console.warn('');

const out = { name: 'helion', binary: binPath, workload: 'cold-start', runs, commands: {} };
for (const cmd of commands) {
  const times = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    const r = spawnSync(binPath, cmd.split(' '), {
      cwd: repoRoot,
      env: {
        ...process.env,
        HELION_DATA_DIR: benchmarkDataDir,
        HELION_CONFIG_DIR: benchmarkDataDir,
      },
      stdio: 'ignore',
      shell: false,
    });
    try {
      requireSuccessfulExit(cmd, r);
    } catch (error) {
      console.error(`[bench] ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    }
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const avg = times.reduce((s, t) => s + t, 0) / times.length;
  const row = {
    minMs: round(times[0] ?? 0),
    p50Ms: round(percentile(times, 50)),
    p95Ms: round(percentile(times, 95)),
    maxMs: round(times[times.length - 1] ?? 0),
    avgMs: round(avg),
  };
  out.commands[cmd] = row;
  console.warn(
    `${cmd.padEnd(16)} min=${String(row.minMs).padStart(6)}ms  p50=${String(row.p50Ms).padStart(6)}ms  p95=${String(row.p95Ms).padStart(6)}ms  avg=${String(row.avgMs).padStart(6)}ms  max=${String(row.maxMs).padStart(6)}ms`,
  );
}

console.warn('');
console.warn(JSON.stringify(out, null, 2));

function round(n) {
  return Math.round(n * 10) / 10;
}

/** Nearest-rank percentile. `sorted` must be ascending; empty is 0. */
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((Math.min(100, Math.max(0, p)) / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))] ?? 0;
}

function printHelp() {
  console.warn(`Usage: bun run scripts/bench-cold-start.mjs [options]

Measures cold-start latency of the compiled Helion binary.

Options:
  --bin <path>    binary to benchmark (default: dist/helion[.exe])
  --runs <n>      runs per command (default: 9)
  -h, --help      show this help
`);
}
