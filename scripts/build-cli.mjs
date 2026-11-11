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
import { copyFileSync, existsSync, statSync } from 'node:fs';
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

const target = targetTriple || defaultTarget();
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
 * Ship the Windows sandbox helper next to the binary.
 *
 * The helper creates the Job Object that contains a sandboxed command's
 * process tree. Without it next to the CLI, the shell tool refuses every
 * command (fail closed) rather than running one uncontained.
 */
function copySandboxHelper(binaryPath) {
  if (platform !== 'win32') return;
  const helperName = 'helion-sandbox.exe';
  const source = join(repoRoot, 'packages', 'sandbox-helper', 'bin', helperName);
  if (!existsSync(source)) {
    console.warn(
      `[build-cli] the sandbox helper is missing (${source}) — build it with \`bun run build:sandbox-helper\`; shell commands will be refused until it exists`,
    );
    return;
  }
  const target = join(dirname(binaryPath), helperName);
  try {
    copyFileSync(source, target);
    console.warn(`[build-cli] sandbox helper ready: ${target}`);
  } catch (err) {
    console.warn(`[build-cli] could not copy the sandbox helper: ${err?.message ?? err}`);
  }
}

function defaultTarget() {
  // bun --compile targets must include the OS. CPU is auto.
  switch (platform) {
    case 'darwin':
      return 'bun-darwin-x64';
    case 'linux':
      return 'bun-linux-x64';
    case 'win32':
      return 'bun-windows-x64';
    default:
      return 'bun-linux-x64';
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
