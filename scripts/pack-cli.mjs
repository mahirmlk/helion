#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { verifyNative } from './lib/native-target.mjs';

const root = resolve(import.meta.dirname, '..');
const platform = { 'win32-x64': 'windows', 'darwin-arm64': 'macos', 'linux-x64': 'linux' }[
  `${process.platform}-${process.arch}`
];
if (!platform)
  throw new Error(`Unsupported CLI package target: ${process.platform}-${process.arch}`);
const source = resolve(process.argv[2] ?? join(root, 'dist'));
const destination = join(root, 'release-cli', platform);
const archive = join(destination, `helion-cli-${platform}-${process.arch}.tgz`);
const version = JSON.parse(readFileSync(join(root, 'packages/cli/package.json'), 'utf8')).version;
const windows = process.platform === 'win32';
const temp = mkdtempSync(join(tmpdir(), 'helion-pack-'));
const stage = join(temp, 'package');
const install = join(temp, 'install');
try {
  mkdirSync(join(stage, 'bin'), { recursive: true });
  for (const name of ['helion', 'helion-sandbox']) {
    const file = windows ? `${name}.exe` : name;
    verifyNative(join(source, file));
    copyFileSync(join(source, file), join(stage, 'bin', file));
    chmodSync(join(stage, 'bin', file), 0o755);
  }
  copyFileSync(join(root, 'LICENSE'), join(stage, 'LICENSE'));
  copyFileSync(join(import.meta.dirname, 'lib/npm-launcher.mjs'), join(stage, 'bin/launcher.mjs'));
  chmodSync(join(stage, 'bin/launcher.mjs'), 0o755);
  const manifest = {
    name: '@mahirmlk/helion',
    version,
    description: 'Helion CLI with its native sandbox helper',
    license: 'MIT',
    repository: 'github:mahirmlk/helion',
    engines: { node: '>=20' },
    os: [process.platform],
    cpu: [process.arch],
    files: ['bin'],
    bin: { helion: 'bin/launcher.mjs' },
  };
  writeFileSync(join(stage, 'package.json'), JSON.stringify(manifest, null, 2));
  const packed = execSync(
    'npm pack --ignore-scripts --offline --no-update-notifier --silent --workspaces=false',
    {
      cwd: stage,
      encoding: 'utf8',
    },
  ).trim();
  mkdirSync(install);
  writeFileSync(join(install, 'package.json'), '{"private":true}');
  const tarball = join(install, 'helion.tgz');
  copyFileSync(join(stage, packed), tarball);
  execSync(
    'npm install --ignore-scripts --offline --no-update-notifier --no-audit --no-fund --no-save --workspaces=false ./helion.tgz',
    {
      cwd: install,
      stdio: 'inherit',
    },
  );
  const command = windows
    ? 'node_modules\\.bin\\helion.cmd --version'
    : './node_modules/.bin/helion --version';
  assert.equal(
    execSync(command, { cwd: install, encoding: 'utf8', timeout: 60000 }).trim(),
    version,
  );
  const binary = join(
    install,
    'node_modules',
    manifest.name,
    'bin',
    windows ? 'helion.exe' : 'helion',
  );
  for (const file of ['helion', 'helion-sandbox']) {
    const name = windows ? `${file}.exe` : file;
    const installed = join(install, 'node_modules', manifest.name, 'bin', name);
    verifyNative(installed);
    assert.ok(
      readFileSync(installed).equals(readFileSync(join(source, name))),
      `Changed binary: ${name}`,
    );
  }
  execFileSync(process.execPath, [join(root, 'scripts/smoke-cli-edit.mjs'), binary], {
    stdio: 'inherit',
  });
  mkdirSync(destination, { recursive: true });
  copyFileSync(tarball, archive);
  process.stdout.write(`Validated CLI package: ${archive}\n`);
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
