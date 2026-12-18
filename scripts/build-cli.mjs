#!/usr/bin/env bun
// Build the `helion` CLI as a standalone single-file binary (SCALING item 2).
//
// Output:
//   dist/helion[.exe]
//
// Honors:
//   --target <triple>   cross-compile target triple (passed to bun build --compile)
//   -o, --out <path>    override the output file path
//   -h, --help          show this help
//
// Requires the Bun runtime: the build goes through `Bun.build` so the
// `react-devtools-core` stub plugin can be applied. See scripts/lib/build.mjs.

import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { platform } from 'node:process';
import { buildBinary } from './lib/build.mjs';

const args = process.argv.slice(2);
let targetTriple = '';
let outPath = '';
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--target') {
    targetTriple = args[++i] ?? '';
  } else if (a === '-o' || a === '--out') {
    outPath = resolve(args[++i] ?? '');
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
const target = targetTriple || defaultTarget();
const hostTarget = `${platform === 'win32' ? 'windows' : platform === 'darwin' ? 'darwin' : 'linux'}-${process.arch === 'arm64' ? 'arm64' : 'x64'}`;
if (!target.includes(hostTarget)) {
  throw new Error(
    `the native mutation broker must match the CLI host target (${hostTarget}); got ${target}`,
  );
}
const helperBuild = spawnSync(
  process.execPath,
  [join(repoRoot, 'packages', 'sandbox-helper', 'scripts', 'build.mjs')],
  { cwd: repoRoot, env: { ...process.env, HELION_SANDBOX_HELPER_STRICT: '1' }, stdio: 'inherit' },
);
if (helperBuild.error) throw helperBuild.error;
if (helperBuild.status !== 0) process.exit(helperBuild.status ?? 1);
const cliEntry = join(repoRoot, 'packages', 'cli', 'src', 'bin', 'helion.ts');
const outName = platform === 'win32' ? 'helion.exe' : 'helion';
const outDir = join(repoRoot, 'dist');
if (!outPath) {
  outPath = join(outDir, outName);
}

if (!existsSync(cliEntry)) {
  console.error(`helion entry not found: ${cliEntry}`);
  process.exit(1);
}

console.warn(`[build-cli] bun build --compile --target ${target} ${cliEntry} --outfile ${outPath}`);
try {
  await buildBinary({
    entry: cliEntry,
    outfile: outPath,
    target,
    ...(process.env.HELION_MINIFY === '1' ? { minify: true } : {}),
    ...(process.env.HELION_SOURCEMAP === '1' ? { sourcemap: true } : {}),
  });
} catch (err) {
  console.error(`[build-cli] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
const st = statSync(outPath);
console.warn(`[build-cli] binary ready: ${outPath} (${st.size} bytes)`);
copySandboxHelper(outPath);
await verifyBinary(outPath);

/**
 * Verify the artifact before it is published.
 *
 * A binary that starts but cannot create a directory is broken on
 * Windows, and `--version` alone does not notice — the session store
 * fails with EPERM only when a command really touches the filesystem.
 * Running the smoke test here means a broken artifact fails the build
 * instead of shipping.
 *
 * The smoke test runs under Node, not under whatever runtime happens to
 * be executing this script: Bun's `node:net` has no Named Pipe support
 * on Windows, so the sidecar smoke test can only connect to a Windows
 * Named Pipe under Node.
 */
function verifyBinary(binaryPath) {
  const smoke = join(repoRoot, 'scripts', 'smoke-cli.mjs');
  const r = spawnSync('node', [smoke, binaryPath], {
    encoding: 'utf8',
    timeout: 120_000,
  });
  if (r.status !== 0) {
    console.error(r.stdout ?? '');
    console.error(r.stderr ?? '');
    throw new Error('the built binary failed its smoke test');
  }
}

/**
 * Ship the native mutation broker next to the binary. Windows also uses this
 * executable for sandbox process containment.
 *
 * The helper creates the Job Object that contains a sandboxed command's
 * process tree. Packaged mutations also fail closed if the broker is absent.
 */
function copySandboxHelper(binaryPath) {
  const helperName = platform === 'win32' ? 'helion-sandbox.exe' : 'helion-sandbox';
  const source = join(repoRoot, 'packages', 'sandbox-helper', 'bin', helperName);
  // The helper is a hard product dependency of the packaged binary
  // (mutation broker + Windows containment): a CLI staged without it
  // exceeds version checks but cannot mutate files. Fail the build
  // instead of warning — releases must never ship the gap silently.
  if (!existsSync(source)) {
    console.error(
      `[build-cli] the native helper is missing (${source}) — build it with \`bun run build:sandbox-helper\``,
    );
    process.exit(1);
  }
  const target = join(dirname(binaryPath), helperName);
  try {
    copyFileSync(source, target);
  } catch (err) {
    console.error(`[build-cli] could not copy the sandbox helper: ${err?.message ?? err}`);
    process.exit(1);
  }
  const stat = statSync(target);
  if (!stat.isFile() || stat.size === 0) {
    console.error(`[build-cli] staged sandbox helper is empty: ${target}`);
    process.exit(1);
  }
  if (platform !== 'win32' && (stat.mode & 0o111) === 0) {
    chmodSync(target, 0o755);
  }
  console.warn(`[build-cli] sandbox helper ready: ${target}`);
}

function defaultTarget() {
  // bun --compile targets must include the OS and match the host CPU:
  // Tauri and the helper are built for the host triple, and an x64 CLI
  // on an arm64 macOS runner is the wrong artifact.
  const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'x64' : null;
  if (arch === null) {
    throw new Error(`unsupported host architecture for CLI build: ${process.arch}`);
  }
  switch (platform) {
    case 'darwin':
      return `bun-darwin-${arch}`;
    case 'linux':
      return `bun-linux-${arch}`;
    case 'win32':
      return `bun-windows-${arch}`;
    default:
      throw new Error(`unsupported host platform for CLI build: ${platform}`);
  }
}

function printHelp() {
  console.warn(`Usage: bun run scripts/build-cli.mjs [options]

Builds the Helion CLI as a standalone binary in dist/.

Options:
  --target <triple>   cross-compile target (e.g. bun-darwin-arm64)
  -o, --out <path>    override the output file path
  -h, --help          show this help

Env:
  HELION_MINIFY=1      pass --minify to bun
  HELION_SOURCEMAP=1   emit an external sourcemap
`);
}
