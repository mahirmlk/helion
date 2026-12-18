#!/usr/bin/env node
// Repeatable workload benchmarks for the §4.14 budget table.
//
// Each bench measures one subsystem over a synthetic, deterministic
// workload and reports nearest-rank p50/p95. Results are only comparable
// with their environment metadata attached (platform, runtime, workload
// size), which every run records. This complements bench-cold-start
// (process startup) and bench:repomap-10k (repo map builder).
//
// Usage: node --import tsx scripts/bench-workloads.mjs [--bench <name|all>] [--reps <n>] [--out <artifact.json>]

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { decode, encode } from '@msgpack/msgpack';
import { formatEvent } from '../packages/cli/src/lib/event-format.ts';
import { ContextManager, DEFAULT_BUDGET } from '../packages/context/src/manager.ts';
import { ApproxTokenizer } from '../packages/context/src/tokenizer.ts';
import { FileStore } from '../packages/fs/src/index.ts';
import { RagIndex } from '../packages/rag/src/store.ts';
import { SessionStore } from '../packages/sessions/src/index.ts';
import { parsePositiveSafeInteger } from './lib/numeric-args.mjs';

const repoRoot = path.resolve(import.meta.dirname, '..');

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

async function timeReps(reps, fn) {
  const samples = [];
  for (let i = 0; i < reps; i++) {
    const start = performance.now();
    await fn(i);
    samples.push(performance.now() - start);
  }
  return samples;
}

function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

// ---------------------------------------------------------------- fs-read
async function benchFsRead(reps) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'helion-bench-read-'));
  try {
    const body = 'x'.repeat(8192);
    for (let i = 0; i < 200; i++) {
      await writeFile(path.join(root, `file-${i}.ts`), `${body}\n// ${i}\n`, 'utf8');
    }
    const store = await FileStore.create(root);
    await timeReps(3, (i) => store.readWithStat(`file-${i % 200}.ts`));
    const samples = await timeReps(reps, (i) => store.readWithStat(`file-${i % 200}.ts`));
    return summarize('fs-read (8KiB file, readWithStat)', samples, {
      files: 200,
      bytesPerFile: 8192,
    });
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

// -------------------------------------------------------------- fs-edit
async function benchFsEdit(reps) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'helion-bench-edit-'));
  try {
    const lines = Array.from({ length: 10_000 }, (_, i) => `line-${i} content`);
    const original = lines.join('\n');
    const target = path.join(root, 'big.txt');
    await writeFile(target, original, 'utf8');
    const store = await FileStore.create(root);
    store.setMutationJournal({ recordPreImage: async () => {} });
    const runOnce = async (i) => {
      await writeFile(target, original, 'utf8');
      const result = await store.applyEdit({
        kind: 'replace',
        path: 'big.txt',
        old: 'line-5000 content',
        new: `line-5000 EDITED ${i}`,
      });
      if (!result.ok) throw new Error(`edit failed: ${result.error}`);
    };
    await timeReps(2, runOnce);
    const samples = await timeReps(reps, runOnce);
    return summarize('fs-edit (10k-line replace)', samples, { lines: 10_000 });
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

// ------------------------------------------------------------- journal
async function benchJournal(reps) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'helion-bench-journal-'));
  const store = new SessionStore(dir);
  try {
    await store.init();
    await store.create({ id: 'bench-session', title: 'bench' });
    const entry = {
      path: 'src/a.ts',
      content: 'x'.repeat(2000),
      nextContent: 'y'.repeat(2000),
    };
    await timeReps(3, () => store.appendFileSnapshot('bench-session', entry));
    const samples = await timeReps(reps, () => store.appendFileSnapshot('bench-session', entry));
    return summarize('journal-append (2KiB snapshot)', samples, { bytesPerEntry: 4000 });
  } finally {
    await store.close().catch(() => {});
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

// ---------------------------------------------------------- compaction
async function benchCompaction(reps) {
  const tokenizer = new ApproxTokenizer();
  const mgr = new ContextManager(tokenizer, {
    ...DEFAULT_BUDGET,
    total: 20_000,
    historyMax: 18_000,
  });
  const filler = 'The quick brown fox jumps over the lazy dog. '.repeat(30);
  const history = [];
  for (let i = 0; i < 240; i++) {
    history.push(
      i % 2 === 0
        ? { role: 'user', content: `Request ${i}: ${filler}` }
        : { role: 'assistant', content: `Answer ${i}: ${filler}` },
    );
  }
  // Build the window by hand: mgr.build() would pre-prune history to
  // budget, leaving compact() nothing to do (a 0.3ms no-op).
  const window = {
    system: 'be brief',
    repoMap: '',
    tools: [],
    workingFiles: new Map(),
    history,
    summary: null,
    retrieved: null,
    related: [],
    totalTokens: 0,
  };
  const compactor = async (messages) =>
    `summary of ${messages.length} messages: ${'key point '.repeat(40)}`;
  await mgr.compact(window, compactor);
  const samples = await timeReps(reps, () => mgr.compact(window, compactor));
  return summarize('compaction-plan (240-msg window, stub summarizer)', samples, {
    messages: history.length,
    budgetTotalTokens: 20_000,
    note: 'local planning/grouping only; provider summarization time excluded',
  });
}

// ----------------------------------------------------------- retrieval
async function benchRetrieval(reps) {
  const rand = lcg(0xc0ffee);
  const vocab = Array.from({ length: 2000 }, (_, i) => `tok${i}`);
  const index = new RagIndex();
  const chunkCount = 100_000;
  const buildStart = performance.now();
  for (let i = 0; i < chunkCount; i++) {
    const words = [];
    for (let w = 0; w < 120; w++) words.push(vocab[Math.floor(rand() * vocab.length)]);
    index.addChunk({
      path: `src/file-${i % 5000}.ts`,
      text: `${words.join(' ')} markerchunk${i}`,
      startLine: 1,
      endLine: 40,
    });
  }
  const buildMs = performance.now() - buildStart;
  const queries = Array.from({ length: 25 }, (_, i) => `markerchunk${i * 3973}`);
  let hits = 0;
  for (const q of queries) {
    const top = index.retrieve(q, 8);
    if (top[0]?.text.includes(q)) hits += 1;
  }
  const samples = await timeReps(reps, (i) => {
    index.retrieve(queries[i % queries.length], 8);
  });
  return summarize('retrieval-query (BM25 over 100k chunks)', samples, {
    chunks: index.size,
    buildMs: round2(buildMs),
    expectedTop1Hits: `${hits}/${queries.length}`,
  });
}

// -------------------------------------------------------- event-format
function benchEventFormat(reps) {
  // formatEvent intentionally returns undefined for streaming deltas.
  const events = [];
  for (let i = 0; i < 1000; i++) {
    events.push({
      type: 'tool_result',
      id: `c${i}`,
      name: i % 3 === 0 ? 'bash' : 'read',
      output: 'x'.repeat(500),
      is_error: i % 10 === 0,
      duration_ms: 3,
    });
  }
  const samples = [];
  for (let r = 0; r < reps; r++) {
    const start = performance.now();
    let total = 0;
    for (const ev of events) {
      const formatted = formatEvent(ev);
      if (typeof formatted !== 'string')
        throw new Error('formatEvent returned no string for tool_result');
      total += formatted.length;
    }
    if (total === 0) throw new Error('formatEvent produced no output');
    samples.push(performance.now() - start);
  }
  return summarize('cli-event-format (1000 events)', samples, { eventsPerRep: events.length });
}

// ------------------------------------------------------------- ipc-sidecar
function sidecarBinary() {
  const targets = {
    'darwin-arm64': 'aarch64-apple-darwin',
    'darwin-x64': 'x86_64-apple-darwin',
    'linux-arm64': 'aarch64-unknown-linux-gnu',
    'linux-x64': 'x86_64-unknown-linux-gnu',
    'win32-arm64': 'aarch64-pc-windows-msvc',
    'win32-x64': 'x86_64-pc-windows-msvc',
  };
  const target = targets[`${process.platform}-${process.arch}`];
  if (!target) return null;
  return path.join(
    repoRoot,
    'apps',
    'desktop',
    'src-tauri',
    'bin',
    `helion-${target}${process.platform === 'win32' ? '.exe' : ''}`,
  );
}

async function benchIpcSidecar(reps) {
  const binary = sidecarBinary();
  if (!binary || !existsSync(binary)) {
    throw new Error(`sidecar binary not found: ${binary}; build it with bun run build:sidecar`);
  }
  const samples = [];
  for (let r = 0; r < reps; r++) {
    const workdir = await mkdtemp(path.join(repoRoot, '.build-tmp', 'bench-ipc-'));
    const socketPath =
      process.platform === 'win32'
        ? `\\\\.\\pipe\\helion-bench-${process.pid}-${r}`
        : path.join(workdir, 'sidecar.sock');
    const token = randomBytes(32).toString('hex');
    const child = spawn(binary, ['run', '--headless', '--cwd', workdir, '--ipc', socketPath], {
      cwd: workdir,
      env: {
        ...process.env,
        ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? 'bench-key',
        HELION_DATA_DIR: path.join(workdir, '.helion-data'),
        HELION_IPC_TOKEN: token,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const start = performance.now();
    try {
      await new Promise((resolve, reject) => {
        const deadline = setTimeout(
          () => reject(new Error('sidecar did not emit session_start in 15s')),
          15_000,
        );
        let buffer = Buffer.alloc(0);
        let socket;
        let attempts = 0;
        const connect = () => {
          socket = net.createConnection(socketPath);
          socket.once('error', (err) => {
            if (err && typeof err === 'object' && err.code === 'ENOENT' && attempts < 100) {
              attempts += 1;
              setTimeout(connect, 50);
              return;
            }
            clearTimeout(deadline);
            reject(err);
          });
          attachSocket(socket);
        };
        const attachSocket = (s) => {
          s.once('connect', () => {
            const payload = Buffer.from(encode({ type: 'auth', protocol_version: 1, token }));
            const header = Buffer.allocUnsafe(4);
            header.writeUInt32BE(payload.length, 0);
            s.write(Buffer.concat([header, payload]));
          });
          s.on('data', (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            while (buffer.length >= 4) {
              const len = buffer.readUInt32BE(0);
              if (buffer.length < 4 + len) break;
              const frame = buffer.subarray(4, 4 + len);
              buffer = buffer.subarray(4 + len);
              try {
                const decoded = decode(frame);
                if (decoded && typeof decoded === 'object' && decoded.type === 'session_start') {
                  clearTimeout(deadline);
                  s.destroy();
                  resolve();
                  return;
                }
              } catch {
                // partial frame; keep reading
              }
            }
          });
        };
        connect();
      });
      samples.push(performance.now() - start);
    } finally {
      try {
        child.kill();
      } catch {}
      await rm(workdir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  }
  return summarize('ipc-sidecar-startup (spawn+auth+session_start)', samples, {
    binary: path.basename(binary),
  });
}

// ------------------------------------------------------------------ main
const BENCHES = {
  'fs-read': (reps) => benchFsRead(reps),
  'fs-edit': (reps) => benchFsEdit(reps),
  journal: (reps) => benchJournal(reps),
  compaction: (reps) => benchCompaction(reps),
  retrieval: (reps) => benchRetrieval(reps),
  'event-format': (reps) => benchEventFormat(reps),
  'ipc-sidecar': (reps) => benchIpcSidecar(reps),
};
const DEFAULT_REPS = {
  'fs-read': 25,
  'fs-edit': 15,
  journal: 50,
  compaction: 10,
  retrieval: 15,
  'event-format': 20,
  'ipc-sidecar': 5,
};

async function main() {
  const args = process.argv.slice(2);
  let bench = 'all';
  let repsOverride;
  let outPath;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--bench') bench = args[++i] ?? '';
    else if (a === '--reps') repsOverride = parsePositiveSafeInteger(args[++i] ?? '', '--reps');
    else if (a === '--out') outPath = args[++i] ?? '';
    else if (a === '--help' || a === '-h') {
      process.stdout.write(
        `Usage: node --import tsx scripts/bench-workloads.mjs [--bench <${Object.keys(BENCHES).join('|')}|all>] [--reps <n>] [--out <file>]\n`,
      );
      return;
    } else {
      throw new Error(`unknown arg: ${a}`);
    }
  }
  const names = bench === 'all' ? Object.keys(BENCHES) : [bench];
  for (const name of names) {
    if (!BENCHES[name])
      throw new Error(
        `unknown bench "${name}" (expected one of ${Object.keys(BENCHES).join(', ')}, all)`,
      );
  }
  const { version } = await import('../packages/cli/src/version.ts');
  const results = [];
  let failed = false;
  for (const name of names) {
    const reps = repsOverride ?? DEFAULT_REPS[name];
    try {
      const result = await BENCHES[name](reps);
      results.push(result);
      process.stdout.write(
        `${result.name}: p50=${result.p50Ms}ms p95=${result.p95Ms}ms min=${result.minMs}ms max=${result.maxMs}ms (n=${result.reps})\n`,
      );
    } catch (err) {
      failed = true;
      results.push({ name, error: err instanceof Error ? err.message : String(err) });
      console.error(`[bench] ${name} FAILED: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const artifact = {
    generatedAt: new Date().toISOString(),
    helionVersion: version,
    platform: `${process.platform}-${process.arch}`,
    runtime: `node ${process.version}`,
    results,
  };
  if (outPath) {
    await writeFile(outPath, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
    process.stdout.write(`artifact written: ${outPath}\n`);
  }
  if (failed) process.exitCode = 1;
}

await main();
