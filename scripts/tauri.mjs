#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';

// On Windows, MSVC link.exe writes response files under %TEMP%. When that
// directory is locked or scanned mid-link, builds fail with
// "LINK : fatal error LNK1104: cannot open file '...lnk{...}.tmp'".
// Point the linker at a workspace-local temp directory instead. The
// directory is gitignored and shared by every Tauri invocation.
const env = { ...process.env };
if (process.platform === 'win32') {
  const tmp = join(resolve(import.meta.dirname, '..'), '.build-tmp', 'cargo-tmp');
  mkdirSync(tmp, { recursive: true });
  env.TEMP = tmp;
  env.TMP = tmp;
}

// Creating the default WebView2 profile under %LOCALAPPDATA% fails on
// machines where real-time antivirus scanning intercepts the new
// browser process ("failed to create webview: 0x800700AA / 0x8000FFFF").
// The same binary starts reliably with a workspace-local profile, so
// dev runs use a scratch folder here. Sessions live in the sidecar
// store and are unaffected; only webview storage (theme prefs) is
// dev-local. A preset WEBVIEW2_USER_DATA_FOLDER always wins.
if (process.argv[2] === 'dev' && process.platform === 'win32' && !env.WEBVIEW2_USER_DATA_FOLDER) {
  const webviewDir = join(resolve(import.meta.dirname, '..'), '.build-tmp', 'webview2-dev');
  mkdirSync(webviewDir, { recursive: true });
  env.WEBVIEW2_USER_DATA_FOLDER = webviewDir;
}

// In dev, Tauri resolves the `helion` sidecar next to the debug binary.
// `bun run build:sidecar` builds into src-tauri/bin, so mirror both
// binaries into target/debug before launching. The sandbox helper must
// stay beside the CLI binary or shell tools fail closed at runtime.
function hostTriple() {
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  if (process.platform === 'win32') return `${arch}-pc-windows-msvc`;
  if (process.platform === 'darwin') return `${arch}-apple-darwin`;
  if (process.platform === 'linux') return `${arch}-unknown-linux-gnu`;
  return null;
}

function stageDevSidecars() {
  const triple = hostTriple();
  if (!triple) return;
  const repoRoot = resolve(import.meta.dirname, '..');
  const binDir = join(repoRoot, 'apps', 'desktop', 'src-tauri', 'bin');
  const targetDir = join(repoRoot, 'apps', 'desktop', 'src-tauri', 'target', 'debug');
  const extension = process.platform === 'win32' ? '.exe' : '';
  mkdirSync(targetDir, { recursive: true });
  for (const name of ['helion', 'helion-sandbox']) {
    const source = join(binDir, `${name}-${triple}${extension}`);
    const destination = join(targetDir, `${name}-${triple}${extension}`);
    if (!existsSync(source)) continue;
    const sourceStat = statSync(source);
    if (existsSync(destination) && statSync(destination).mtimeMs >= sourceStat.mtimeMs) {
      continue;
    }
    copyFileSync(source, destination);
  }
}

if (process.argv[2] === 'dev') {
  stageDevSidecars();
}

const args = process.argv.slice(2).map((arg) => (arg.includes(' ') ? `"${arg}"` : arg));
const child = spawn('tauri', args, {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env,
});

child.on('error', (error) => {
  console.error(`Failed to launch the Tauri CLI: ${error.message}`);
  console.error('Run `bun install` in apps/desktop so @tauri-apps/cli is available.');
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.exit(1);
  }
  process.exit(code ?? 1);
});
