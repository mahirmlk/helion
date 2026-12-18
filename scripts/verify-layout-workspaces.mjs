#!/usr/bin/env bun
// Verify the panel-layout rules without a test runner.
//
// `packages/cli/test/layout-workspaces.test.ts` covers the same behaviour
// under vitest. This script is the same check for an environment where the
// test runner is not available — it needs nothing but bun, and it prints
// what it checked.
//
// Usage: bun scripts/verify-layout-workspaces.mjs
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { MIN_CHAT_WIDTH, clampPanelWidths } = await import('../packages/cli/src/lib/layout.js');

let failures = 0;
function check(name, cond, detail) {
  // biome-ignore lint/suspicious/noConsole: verification output
  if (cond) console.log(`ok - ${name}`);
  // biome-ignore lint/suspicious/noConsole: verification output
  else console.log(`NOT OK - ${name}${detail ? `: ${detail}` : ''}`);
  if (!cond) failures++;
}

// clampPanelWidths (pure)
const base = { sessionsWidth: 22, contextWidth: 30 };
check(
  'keeps widths on wide terminals',
  JSON.stringify(
    clampPanelWidths({ columns: 120, ...base, showSessions: true, showContext: true }),
  ) === JSON.stringify({ sessions: 22, context: 30 }),
);
const narrow = clampPanelWidths({ columns: 80, ...base, showSessions: true, showContext: true });
check(
  'shrinks on narrow, keeps chat room',
  narrow.sessions + narrow.context <= 80 - MIN_CHAT_WIDTH &&
    narrow.sessions > 0 &&
    narrow.context > 0,
  JSON.stringify(narrow),
);
check(
  'collapses on very narrow',
  JSON.stringify(
    clampPanelWidths({ columns: 40, ...base, showSessions: true, showContext: true }),
  ) === JSON.stringify({ sessions: 0, context: 0 }),
);
check(
  'ignores hidden panels',
  JSON.stringify(
    clampPanelWidths({ columns: 80, ...base, showSessions: false, showContext: true }),
  ) === JSON.stringify({ sessions: 0, context: 30 }),
);

// named workspaces — defaultConfigDir() reads HELION_CONFIG_DIR at call time,
// so set the env before importing. (The vitest suite uses vi.resetModules for
// the same reason; here a fresh process env is enough.)
const tmpCfg = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-verify-ws-'));
const prev = process.env.HELION_CONFIG_DIR;
process.env.HELION_CONFIG_DIR = tmpCfg;
const { loadWorkspaces, saveWorkspace, loadWorkspace } = await import(
  '../packages/cli/src/lib/layout.js'
);
try {
  check('starts empty', (await loadWorkspaces()).length === 0);
  const entry = await saveWorkspace('Wide', { sessionsWidth: 35, contextWidth: 25 });
  check('id normalized', entry.id === 'wide', entry.id);
  check('load by id', (await loadWorkspace('wide'))?.name === 'Wide');
  check('load by name', (await loadWorkspace('Wide'))?.name === 'Wide');
  check('count 1', (await loadWorkspaces()).length === 1);
  await saveWorkspace('Focus', { sessionsWidth: 18, contextWidth: 22 });
  await saveWorkspace('Focus', { sessionsWidth: 20, contextWidth: 24 });
  const all = (await loadWorkspaces()).filter((w) => w.id === 'focus');
  check(
    'overwrite',
    all.length === 1 && all[0].sessionsWidth === 20 && all[0].contextWidth === 24,
    JSON.stringify(await loadWorkspaces()),
  );
  check('unknown null', (await loadWorkspace('nope')) === null);
  let threw = false;
  try {
    await saveWorkspace('!!!', { sessionsWidth: 22, contextWidth: 30 });
  } catch {
    threw = true;
  }
  check('rejects empty name', threw);
} finally {
  // `delete` is the correct Node API for removing an env var (see layout-workspaces.test.ts).
  if (prev === undefined) process.env.HELION_CONFIG_DIR = undefined;
  else process.env.HELION_CONFIG_DIR = prev;
  await fsp.rm(tmpCfg, { recursive: true, force: true });
}

// biome-ignore lint/suspicious/noConsole: verification output
console.log(failures === 0 ? 'ALL OK' : `${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
