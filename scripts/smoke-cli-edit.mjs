#!/usr/bin/env node
// Extracted-CLI edit journey smoke test (HELION_SHIP R2).
//
// Runs the packaged binary from an isolated directory (no source
// checkout, no development PATH assumptions) against a local stub
// OpenAI-compatible endpoint and proves the shipped pair works end to
// end:
//   1. a permission-denied write creates nothing,
//   2. an approved write goes through the native mutation broker,
//      lands on disk, and is recorded in the session journal,
//   3. the session survives a restart read (`sessions show --json`),
//   4. the same binary WITHOUT its adjacent helper refuses the
//      mutation and leaves the target untouched.
//
// Usage: node scripts/smoke-cli-edit.mjs [path-to-binary]

import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import process from 'node:process';

const repoRoot = path.resolve(import.meta.dirname, '..');
const binary = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(repoRoot, 'dist', process.platform === 'win32' ? 'helion.exe' : 'helion');
const helperName = process.platform === 'win32' ? 'helion-sandbox.exe' : 'helion-sandbox';
const helperPath = path.join(path.dirname(binary), helperName);

function fail(message) {
  console.error(`cli edit smoke FAILED: ${message}`);
  process.exit(1);
}

if (!existsSync(binary)) fail(`binary not found: ${binary} (build it with bun run build:cli)`);
if (!existsSync(helperPath) || statSync(helperPath).size === 0) {
  fail(`adjacent helper missing or empty: ${helperPath}`);
}

// ------------------------------------------------------ stub model server
const stubState = { nextWritePath: 'edited.txt', requests: 0 };
function sseChunk(delta, finishReason = null) {
  return `data: ${JSON.stringify({
    id: 'chatcmpl-smoke',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'smoke-model',
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  })}\n\n`;
}
const server = createServer((req, res) => {
  if (process.env.SMOKE_DEBUG) console.error(`[smoke-stub] ${req.method} ${req.url}`);
  if (req.method !== 'POST') {
    res.writeHead(404).end();
    return;
  }
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });
  req.on('end', () => {
    stubState.requests += 1;
    let messages = [];
    try {
      messages = JSON.parse(body).messages ?? [];
    } catch {
      messages = [];
    }
    const sawToolResult = messages.some((m) => m.role === 'tool');
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (sawToolResult) {
      res.write(sseChunk({ content: 'done' }));
      res.write(sseChunk({}, 'stop'));
    } else {
      const args = JSON.stringify({ path: stubState.nextWritePath, content: 'hello from smoke\n' });
      const half = Math.ceil(args.length / 2);
      res.write(
        sseChunk({
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'call_write',
              type: 'function',
              function: { name: 'write', arguments: '' },
            },
          ],
        }),
      );
      res.write(
        sseChunk({ tool_calls: [{ index: 0, function: { arguments: args.slice(0, half) } }] }),
      );
      res.write(
        sseChunk({ tool_calls: [{ index: 0, function: { arguments: args.slice(half) } }] }),
      );
      res.write(sseChunk({}, 'tool_calls'));
    }
    res.end('data: [DONE]\n\n');
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

// ------------------------------------------------------------- workspaces
const smokeRoot = path.join(repoRoot, '.build-tmp');
mkdirSync(smokeRoot, { recursive: true });
const work = await mkdtemp(path.join(smokeRoot, 'cli-edit-smoke-'));
const workspace = path.join(work, 'workspace');
const isolatedBinDir = path.join(work, 'isolated-bin');
const configDir = path.join(work, 'config');
const dataDir = path.join(work, 'data');
await mkdirSync(workspace, { recursive: true });
await mkdirSync(isolatedBinDir, { recursive: true });
await mkdirSync(configDir, { recursive: true });
await writeFile(
  path.join(configDir, 'models.yaml'),
  [
    'providers:',
    '  stub:',
    '    type: custom',
    '    apiKey: smoke-key',
    `    baseURL: http://127.0.0.1:${port}/v1`,
    'models:',
    '  default:',
    '    providerId: stub',
    '    model: smoke-model',
    '',
  ].join('\n'),
  'utf8',
);
const denyPermissions = path.join(work, 'deny.json');
const allowPermissions = path.join(work, 'allow.json');
await writeFile(denyPermissions, JSON.stringify({ deny: ['Write', 'Edit'] }), 'utf8');
await writeFile(
  allowPermissions,
  JSON.stringify({ allow: ['Write', 'Edit', 'Read', 'Glob', 'Grep'], default: 'deny' }),
  'utf8',
);

// Async spawn is load-bearing: the stub model server lives in this
// process, and a synchronous spawn would starve its event loop.
function runHelion(binPath, args) {
  return new Promise((resolve) => {
    const child = spawn(binPath, args, {
      cwd: workspace,
      env: {
        ...process.env,
        HELION_CONFIG_DIR: configDir,
        HELION_DATA_DIR: dataDir,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), 60_000);
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      resolve({ status: null, signal: null, error, stdout, stderr });
    });
    child.once('close', (status, signal) => {
      clearTimeout(timer);
      if (status !== 0) {
        console.error(
          `[smoke] ${path.basename(binPath)} ${args.join(' ')} -> status=${status} signal=${signal}\nstdout: ${stdout}\nstderr: ${stderr}`,
        );
      }
      resolve({ status, signal, error: undefined, stdout, stderr });
    });
  });
}

let exitCode = 0;
try {
  // 1. Denied write creates nothing.
  stubState.nextWritePath = 'edited.txt';
  const denied = await runHelion(binary, [
    'run',
    '--persist',
    '--session-id',
    'smoke-denied',
    '--permissions',
    denyPermissions,
    '--prompt',
    'write the file',
  ]);
  if (denied.status !== 0) fail(`denied run exited ${denied.status}: ${denied.stderr ?? ''}`);
  if (existsSync(path.join(workspace, 'edited.txt'))) {
    fail('denied write created edited.txt');
  }

  // 2. Approved write goes through the broker and lands on disk.
  const approved = await runHelion(binary, [
    'run',
    '--persist',
    '--session-id',
    'smoke-approved',
    '--permissions',
    allowPermissions,
    '--prompt',
    'write the file',
  ]);
  if (approved.status !== 0)
    fail(`approved run exited ${approved.status}: ${approved.stderr ?? ''}`);
  const written = path.join(workspace, 'edited.txt');
  if (!existsSync(written)) {
    fail(
      `approved write did not create edited.txt\nstdout: ${approved.stdout}\nstderr: ${approved.stderr}`,
    );
  }
  const content = readFileSync(written, 'utf8');
  if (content !== 'hello from smoke\n')
    fail(`unexpected edited.txt content: ${JSON.stringify(content)}`);

  // 3. Journal recorded the mutation; restart read shows the session.
  // The journal flushes into SQLite on store close (commit-then-truncate),
  // so after a clean exit the record lives in helion.db, not the .journal
  // append log — search the whole session directory's bytes either way.
  const sessionsRoot = path.join(dataDir, 'sessions');
  let sessionBytes = '';
  const collect = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) collect(full);
      else {
        try {
          sessionBytes += `${readFileSync(full, 'utf8')}\n`;
        } catch {
          /* binary debris */
        }
      }
    }
  };
  if (existsSync(sessionsRoot)) collect(sessionsRoot);
  if (!sessionBytes.includes('edited.txt')) fail('mutation journal does not mention edited.txt');
  const shown = await runHelion(binary, ['sessions', 'show', 'smoke-approved', '--json']);
  if (shown.status !== 0) fail(`sessions show exited ${shown.status}: ${shown.stderr ?? ''}`);
  if (!shown.stdout.includes('smoke-approved'))
    fail('sessions show did not return the approved session');

  // 4. Without the adjacent helper, the same binary refuses to mutate.
  copyFileSync(binary, path.join(isolatedBinDir, path.basename(binary)));
  stubState.nextWritePath = 'edited2.txt';
  const isolated = await runHelion(path.join(isolatedBinDir, path.basename(binary)), [
    'run',
    '--permissions',
    allowPermissions,
    '--prompt',
    'write the other file',
  ]);
  if (isolated.status !== 0)
    fail(`isolated run exited ${isolated.status}: ${isolated.stderr ?? ''}`);
  if (existsSync(path.join(workspace, 'edited2.txt'))) {
    fail('mutation succeeded without the adjacent helper (broker must fail closed)');
  }
  if (readFileSync(written, 'utf8') !== 'hello from smoke\n') {
    fail('edited.txt changed during the isolated run');
  }
} catch (err) {
  exitCode = 1;
  console.error(`cli edit smoke FAILED: ${err instanceof Error ? err.message : String(err)}`);
} finally {
  server.close();
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => {});
}
if (exitCode === 0) {
  console.warn(
    `cli edit smoke OK — denied/approved/journal/restart/helper-absent journey passed (${stubState.requests} stub requests)`,
  );
} else {
  process.exit(1);
}
