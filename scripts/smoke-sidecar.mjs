#!/usr/bin/env node
// Sidecar smoke test.
//
// Spawns the packaged Desktop sidecar in headless/IPC mode, connects to the
// transport, and asserts that it publishes a `session_start` event.
//
// This is the executable form of the Phase 0 acceptance gate: "the sidecar
// starts and can emit `session_start`". It exercises the built binary, not
// the TypeScript sources, because the packaging path is where the contract
// used to break (the sidecar used to be spawned with `run --headless --ipc`
// while `run` required `--prompt`).
//
// Usage: node scripts/smoke-sidecar.mjs [path-to-sidecar]

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { decode, encode } from '@msgpack/msgpack';

const repoRoot = path.resolve(import.meta.dirname, '..');
// The child is spawned with `cwd` set to a scratch directory, and a relative
// program path would be resolved against *that* directory — so the binary
// path has to be absolute before it is handed to `spawn`.
const sidecarTargets = {
  'darwin-arm64': 'aarch64-apple-darwin',
  'darwin-x64': 'x86_64-apple-darwin',
  'linux-arm64': 'aarch64-unknown-linux-gnu',
  'linux-x64': 'x86_64-unknown-linux-gnu',
  'win32-arm64': 'aarch64-pc-windows-msvc',
  'win32-x64': 'x86_64-pc-windows-msvc',
};
const target = sidecarTargets[`${process.platform}-${process.arch}`];
const binary = process.argv[2]
  ? path.resolve(process.argv[2])
  : target
    ? path.join(
        repoRoot,
        'apps',
        'desktop',
        'src-tauri',
        'bin',
        `helion-${target}${process.platform === 'win32' ? '.exe' : ''}`,
      )
    : '';

if (!binary || !existsSync(binary)) {
  console.error(`sidecar binary not found: ${binary}`);
  console.error('build it first with: bun run build:sidecar');
  process.exit(1);
}

const smokeRoot = path.join(repoRoot, '.build-tmp');
await mkdir(smokeRoot, { recursive: true });
const workdir = await mkdtemp(path.join(smokeRoot, 'sidecar-smoke-'));
const dataDir = await mkdtemp(path.join(smokeRoot, 'sidecar-data-'));
const socketPath =
  process.platform === 'win32'
    ? `\\\\.\\pipe\\helion-smoke-${process.pid}`
    : path.join(workdir, 'sidecar.sock');

// The sidecar's IPC handshake is authenticated: the host presents this
// shared secret as its first frame.
const authToken = randomBytes(32).toString('hex');

let stderr = '';
let child = null;

function spawnSidecar() {
  const proc = spawn(binary, ['run', '--headless', '--cwd', workdir, '--ipc', socketPath], {
    cwd: workdir,
    env: {
      ...process.env,
      // A placeholder key is enough: the sidecar only needs a constructed
      // provider to start, and no prompt is sent during the smoke test.
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? 'smoke-test-key',
      HELION_IPC_TOKEN: authToken,
      // Keep the smoke test out of the user's real session store: the
      // sidecar opens a session, and that must not land in the app data
      // directory.
      //
      // The data directory is deliberately *not* inside the sidecar's
      // working directory: a compiled Bun binary cannot create a
      // directory underneath its own working directory (the path is
      // resolved inside the binary's embedded filesystem), and the
      // sidecar would die on it before it ever bound its transport.
      HELION_DATA_DIR: dataDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stderr.on('data', (d) => {
    stderr += d.toString('utf8');
  });
  proc.stdout.on('data', () => {
    /* the sidecar speaks over IPC, not stdout */
  });
  child = proc;
  return proc;
}

spawnSidecar();

function cleanup(code) {
  try {
    child?.kill();
  } catch {
    /* already gone */
  }
  void Promise.all([
    rm(workdir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }),
    rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }),
  ]).finally(() => process.exit(code));
}

// The sidecar loads the whole CLI graph before it binds the transport, so
// the pipe can appear a few seconds after the process starts — longer on a
// cold page cache or a loaded machine. The window is a deadline, not a fixed
// number of attempts: an attempt count makes the test a coin flip on a slow
// machine, which is how a broken sidecar once slipped through.
const CONNECT_TIMEOUT_MS = 60_000;

function connectWithRetry() {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + CONNECT_TIMEOUT_MS;
    const attempt = () => {
      const socket = net.createConnection(socketPath);
      socket.once('connect', () => {
        // Authenticate first: the sidecar routes nothing until the shared
        // secret has been presented.
        const payload = Buffer.from(
          encode({ type: 'auth', protocol_version: 1, token: authToken }),
        );
        const header = Buffer.allocUnsafe(4);
        header.writeUInt32BE(payload.length, 0);
        socket.write(Buffer.concat([header, payload]));
        resolve(socket);
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() >= deadline) {
          reject(new Error(`could not connect to ${socketPath}`));
          return;
        }
        setTimeout(attempt, 50);
      });
    };
    attempt();
  });
}

// A sidecar that dies before it binds its transport is a failure, but
// Windows can refuse the sidecar's first directory creation while it scans
// a freshly written executable — so the sidecar is started again before the
// attempt is called a failure.
const START_ATTEMPTS = 4;

async function connectWithRespawn() {
  let lastError = null;
  for (let attempt = 1; attempt <= START_ATTEMPTS; attempt++) {
    if (child?.exitCode !== null && child?.exitCode !== undefined) {
      // The previous sidecar is gone; start another one.
    }
    try {
      return await connectWithRetry();
    } catch (err) {
      lastError = err;
      if (attempt === START_ATTEMPTS) break;
      console.warn(`sidecar smoke test: attempt ${attempt} failed, restarting the sidecar`);
      try {
        child?.kill();
      } catch {
        /* already gone */
      }
      spawnSidecar();
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

try {
  const socket = await connectWithRespawn();
  const first = await new Promise((resolve, reject) => {
    let pending = Buffer.alloc(0);
    const timer = setTimeout(
      () => reject(new Error('timed out waiting for the first frame')),
      10_000,
    );
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      if (pending.length < 4) return;
      const len = pending.readUInt32BE(0);
      if (pending.length < 4 + len) return;
      clearTimeout(timer);
      resolve(decode(pending.subarray(4, 4 + len)));
    });
  });
  socket.destroy();

  if (!first || typeof first !== 'object' || first.type !== 'session_start') {
    console.error(`unexpected first frame: ${JSON.stringify(first)}`);
    console.error(stderr);
    cleanup(1);
  } else {
    console.warn(
      `sidecar smoke test OK — first frame: ${first.type} (${first.session_id ?? 'no id'})`,
    );
    cleanup(0);
  }
} catch (err) {
  console.error(`sidecar smoke test failed: ${err instanceof Error ? err.message : String(err)}`);
  console.error(stderr);
  cleanup(1);
}
