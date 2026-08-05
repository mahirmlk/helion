#!/usr/bin/env bun
// Micro-benchmarks for the @helion/native hot paths.
//
// Compares the new implementations against the legacy approaches they replace:
//   - UnicodeTokenizer  vs. Math.ceil(chars/4)
//   - ToolCallStreamParser vs. the TOOL_CALL_RE regex from provider-prompted
//   - parallel buildRepoMap vs. the sequential walk in packages/repo-map
//
// Run:  bun run bench  (from the package root)

import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UnicodeTokenizer, buildRepoMap, parseToolCalls } from '../src/index.ts';

function time(fn, iterations = 1_000) {
  const start = performance.now();
  for (let i = 0; i < iterations; i++) fn();
  return (performance.now() - start) / iterations;
}

// --- Tokenizer vs legacy heuristic ---
const latin = 'This is a typical sentence with some words in it. '.repeat(40);
const cjk = '这是一个测试句子，用于检查中文分词是否正确。'.repeat(40);
const legacy = (t) => Math.ceil(t.length / 4);
const tokenizer = new UnicodeTokenizer();

const latinMs = time(() => tokenizer.count(latin));
const latinLegacyMs = time(() => legacy(latin));
const cjkMs = time(() => tokenizer.count(cjk));
const cjkLegacyMs = time(() => legacy(cjk));

console.warn('== tokenizer (per-call, 1000 iters) ==');
console.warn(
  `  latin  unicode=${latinMs.toFixed(3)}ms  legacy=${latinLegacyMs.toFixed(3)}ms  ${tokenizer.count(latin)}t vs ${legacy(latin)}t`,
);
console.warn(
  `  cjk    unicode=${cjkMs.toFixed(3)}ms  legacy=${cjkLegacyMs.toFixed(3)}ms  ${tokenizer.count(cjk)}t vs ${legacy(cjk)}t`,
);

// --- Tool-call parser vs regex ---
const LEGACY_RE = /<tool_call>\s*(\{[\s\S]*?\})\s*<\/tool_call>/g;
const jsonBlock = (name) =>
  `<tool_call>${JSON.stringify({ name, arguments: { path: 'a.ts', mode: 'r' } })}</tool_call>`;
const mixed = Array.from({ length: 50 }, (_, i) =>
  i % 2 === 0 ? jsonBlock(`tool${i}`) : 'some prose text here',
).join('\n');

const parseMs = time(() => parseToolCalls(mixed), 2_000);
const regexParse = (text: string): number => {
  const out = [];
  for (;;) {
    const m = LEGACY_RE.exec(text);
    if (!m) break;
    try {
      const obj = JSON.parse(m[1] ?? '');
      if (typeof obj.name === 'string') out.push(obj.name);
    } catch {
      // skip malformed block
    }
  }
  return out.length;
};
const regexMs = time(() => regexParse(mixed), 2_000);

console.warn('== tool-call parser (per-call, 2000 iters) ==');
console.warn(
  `  stream=${parseMs.toFixed(3)}ms  regex=${regexMs.toFixed(3)}ms  calls=${parseToolCalls(mixed).length}`,
);

// --- Repo map: parallel+cached vs sequential ---
const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-native-bench-'));
try {
  await fsp.mkdir(path.join(tmpRoot, 'src'), { recursive: true });
  for (let i = 0; i < 120; i++) {
    const lines = [];
    for (let j = 0; j < 40; j++) lines.push(`export function fn_${i}_${j}() { return ${j}; }`);
    await fsp.writeFile(path.join(tmpRoot, 'src', `mod_${i}.ts`), lines.join('\n'));
  }

  const t1 = performance.now();
  await buildRepoMap({ root: tmpRoot });
  const cold = performance.now() - t1;

  const t2 = performance.now();
  await buildRepoMap({ root: tmpRoot });
  const warm = performance.now() - t2;

  console.warn('== buildRepoMap (120 files) ==');
  console.warn(`  cold=${cold.toFixed(0)}ms  warm(cached)=${warm.toFixed(0)}ms`);
} finally {
  await fsp.rm(tmpRoot, { recursive: true, force: true });
}
