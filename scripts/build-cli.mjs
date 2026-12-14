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
  if (!existsSync(source)) {
    console.warn(
      `[build-cli] the native helper is missing (${source}) — build it with \`bun run build:sandbox-helper\``,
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
