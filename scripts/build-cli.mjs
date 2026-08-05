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

import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { platform } from 'node:process';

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

const bunArgs = [
  'build',
  '--compile',
  '--target',
  targetTriple || defaultTarget(),
  '--external',
  'react-devtools-core',
  cliEntry,
  '--outfile',
  outPath,
  ...(process.env.HELION_MINIFY === '1' ? ['--minify'] : []),
  ...(process.env.HELION_SOURCEMAP === '1' ? ['--sourcemap=external'] : []),
];
console.warn(`[build-cli] bun ${bunArgs.join(' ')}`);
const r = spawnSync('bun', bunArgs, {
  cwd: repoRoot,
  stdio: 'inherit',
  shell: platform === 'win32',
});
if (r.status !== 0) {
  console.error(`[build-cli] bun build failed (status ${r.status})`);
  process.exit(r.status ?? 1);
}
if (!existsSync(outPath)) {
  console.error(`[build-cli] binary missing after build: ${outPath}`);
  process.exit(1);
}
const st = statSync(outPath);
console.warn(`[build-cli] binary ready: ${outPath} (${st.size} bytes)`);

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
