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
const socketPath =
  process.platform === 'win32'
    ? `\\\\.\\pipe\\helion-smoke-${process.pid}`
    : path.join(workdir, 'sidecar.sock');

// The sidecar's IPC handshake is authenticated: the host presents this
// shared secret as its first frame.
const authToken = randomBytes(32).toString('hex');

const child = spawn(binary, ['run', '--headless', '--cwd', workdir, '--ipc', socketPath], {
  cwd: workdir,
  env: {
    ...process.env,
    // A placeholder key is enough: the sidecar only needs a constructed
    // provider to start, and no prompt is sent during the smoke test.
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? 'smoke-test-key',
    HELION_DATA_DIR: path.join(workdir, '.helion-data'),
    HELION_IPC_TOKEN: authToken,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let stderr = '';
child.stderr.on('data', (d) => {
  stderr += d.toString('utf8');
});
child.stdout.on('data', () => {
  /* the sidecar speaks over IPC, not stdout */
});

function cleanup(code) {
  try {
    child.kill();
  } catch {
    /* already gone */
  }
  void rm(workdir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).finally(() =>
    process.exit(code),
  );
}

function connectWithRetry(attempts = 100) {
  return new Promise((resolve, reject) => {
    const attempt = (left) => {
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
        if (left <= 0) {
          reject(new Error(`could not connect to ${socketPath}`));
          return;
        }
        setTimeout(() => attempt(left - 1), 50);
      });
    };
    attempt(attempts);
  });
}

try {
  const socket = await connectWithRetry();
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
