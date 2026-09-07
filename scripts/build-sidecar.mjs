#!/usr/bin/env bun
// Build the `helion` CLI as a single-file binary and place it where the
// Tauri app expects to spawn it.
//
// Output:
//   apps/desktop/src-tauri/bin/helion-<target-triple>[.exe]
//
// Honors:
//   HELION_SIDECAR_DIR  override the destination directory
//   HELION_SIDECAR_OUT  override the destination file path
//   --target <triple>   cross-compile target triple (passed to bun build --compile)
//   --skip-bun          don't run `bun build --compile`; just copy an existing binary
//   --source <path>     with --skip-bun, copy from <path> instead of looking in dist/

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { platform } from 'node:process';

const args = process.argv.slice(2);
let skipBun = false;
let sourcePath = '';
let targetTriple = '';
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--skip-bun') {
    skipBun = true;
  } else if (a === '--source') {
    sourcePath = args[++i] ?? '';
  } else if (a === '--target') {
    targetTriple = args[++i] ?? '';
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
const outDir =
  process.env.HELION_SIDECAR_DIR ?? join(repoRoot, 'apps', 'desktop', 'src-tauri', 'bin');
const bunTarget = targetTriple || defaultTarget();
const tauriTargetTriple = targetTripleForBunTarget(bunTarget);
const isWindowsTarget = tauriTargetTriple.endsWith('-windows-msvc');
const executableExtension = isWindowsTarget ? '.exe' : '';
const outName = `helion-${tauriTargetTriple}${executableExtension}`;
const outPath = process.env.HELION_SIDECAR_OUT ?? join(outDir, outName);

if (!skipBun) {
  if (!existsSync(cliEntry)) {
    console.error(`helion entry not found: ${cliEntry}`);
    process.exit(1);
  }
  mkdirSync(outDir, { recursive: true });
  const tmpOut = join(
    outDir,
    `.helion-${tauriTargetTriple}.tmp-${process.pid}-${Date.now()}${executableExtension}`,
  );
  const bunArgs = [
    'build',
    '--compile',
    '--target',
    bunTarget,
    '--external',
    'react-devtools-core',
    cliEntry,
    '--outfile',
    tmpOut,
  ];
  console.warn(`[build-sidecar] bun ${bunArgs.join(' ')}`);
  const r = spawnSync('bun', bunArgs, {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: platform === 'win32',
  });
  if (r.status !== 0) {
    console.error(`[build-sidecar] bun build failed (status ${r.status})`);
    process.exit(r.status ?? 1);
  }
  if (existsSync(outPath)) {
    try {
      unlinkSync(outPath);
    } catch {
      /* ignore */
    }
  }
  copyFileSync(tmpOut, outPath);
  try {
    unlinkSync(tmpOut);
  } catch {
    /* ignore */
  }
} else {
  if (!sourcePath) {
    console.error('--skip-bun requires --source <path>');
    process.exit(2);
  }
  const abs = resolve(sourcePath);
  if (!existsSync(abs)) {
    console.error(`source not found: ${abs}`);
    process.exit(1);
  }
  mkdirSync(outDir, { recursive: true });
  copyFileSync(abs, outPath);
}

if (!existsSync(outPath)) {
  console.error(`[build-sidecar] sidecar missing after build: ${outPath}`);
  process.exit(1);
}
const st = statSync(outPath);
console.warn(`[build-sidecar] sidecar ready: ${outPath} (${st.size} bytes)`);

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

function targetTripleForBunTarget(bunTarget) {
  switch (bunTarget) {
    case 'bun-darwin-arm64':
      return 'aarch64-apple-darwin';
    case 'bun-darwin-x64':
      return 'x86_64-apple-darwin';
    case 'bun-linux-arm64':
      return 'aarch64-unknown-linux-gnu';
    case 'bun-linux-x64':
      return 'x86_64-unknown-linux-gnu';
    case 'bun-windows-x64':
      return 'x86_64-pc-windows-msvc';
    default:
      console.error(`unsupported Bun compile target: ${bunTarget}`);
      process.exit(2);
  }
}

function printHelp() {
  console.warn(`Usage: bun run scripts/build-sidecar.mjs [options]

Options:
  --target <triple>   cross-compile target (e.g. bun-darwin-arm64)
  --skip-bun          don't build; just copy --source <path> to the sidecar location
  --source <path>     source binary when using --skip-bun
  -h, --help          show this help

Env:
  HELION_SIDECAR_DIR  override output directory
  HELION_SIDECAR_OUT  override output file path
`);
}

void basename;
