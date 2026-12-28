import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path, { basename } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const validator = path.join(repoRoot, 'scripts', 'validate-release-assets.mjs');

function createReleaseFixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'helion-release-assets-'));
  const files = [
    ['helion-desktop-windows', 'helion-windows.spdx.json'],
    ['helion-desktop-windows', 'helion.msi'],
    ['helion-desktop-windows', 'helion-setup.exe'],
    ['helion-desktop-darwin', 'helion-darwin.spdx.json'],
    ['helion-desktop-darwin', 'helion.dmg'],
    ['helion-desktop-linux', 'helion-linux.spdx.json'],
    ['helion-desktop-linux', 'helion.deb'],
    ['helion-cli-windows', 'helion-cli-windows-x64.zip'],
    ['helion-cli-macos', 'helion-cli-macos.zip'],
    ['helion-cli-linux', 'helion-cli-linux-x64.tar.gz'],
    ['helion-cli-windows', 'helion-cli-windows-x64.tgz'],
    ['helion-cli-macos', 'helion-cli-macos-arm64.tgz'],
    ['helion-cli-linux', 'helion-cli-linux-x64.tgz'],
  ];
  for (const [directory, filename] of files) {
    const fullDirectory = path.join(root, directory);
    mkdirSync(fullDirectory, { recursive: true });
    writeFileSync(path.join(fullDirectory, filename), `${directory}/${filename}`);
  }
  return {
    root,
    files: files.map(([directory, filename]) => path.join(root, directory, filename)),
  };
}

test('validates Desktop installers, standalone CLI archives, and checksums', () => {
  const { root, files } = createReleaseFixture();
  const output = path.join(root, 'github-output.txt');
  try {
    const result = spawnSync(process.execPath, [validator, root], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_OUTPUT: output },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /four installers, three CLI archives, three npm packages, and three SBOMs/,
    );

    const checksumLines = readFileSync(path.join(root, 'SHA256SUMS'), 'utf8').trim().split('\n');
    assert.equal(checksumLines.length, files.length);
    const filesByName = new Map(files.map((file) => [basename(file), file]));
    for (const line of checksumLines) {
      const match = /^([a-f0-9]{64}) {2}(.+)$/.exec(line);
      assert.ok(match, `invalid checksum line: ${line}`);
      const [, expectedDigest, filename] = match;
      const file = filesByName.get(filename);
      assert.ok(file, `unexpected release asset in checksums: ${filename}`);
      const actualDigest = createHash('sha256').update(readFileSync(file)).digest('hex');
      assert.equal(actualDigest, expectedDigest, `wrong checksum for ${filename}`);
    }
    assert.match(readFileSync(output, 'utf8'), /RELEASE_ASSETS<<HELION_RELEASE_ASSETS/);
    assert.match(readFileSync(output, 'utf8'), /helion-cli-windows-x64\.zip/);
    assert.match(readFileSync(output, 'utf8'), /helion-cli-macos\.zip/);
    assert.match(readFileSync(output, 'utf8'), /helion-cli-linux-x64\.tar\.gz/);
    for (const file of files.filter((path) => path.endsWith('.tgz'))) {
      assert.ok(readFileSync(output, 'utf8').includes(basename(file)));
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('rejects a missing platform npm package', () => {
  const { root } = createReleaseFixture();
  try {
    rmSync(path.join(root, 'helion-cli-macos', 'helion-cli-macos-arm64.tgz'));
    const result = spawnSync(process.execPath, [validator, root], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_OUTPUT: path.join(root, 'github-output.txt') },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Expected one macOS npm package/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('rejects release output that is missing a platform CLI archive', () => {
  const { root } = createReleaseFixture();
  const output = path.join(root, 'github-output.txt');
  try {
    rmSync(path.join(root, 'helion-cli-macos', 'helion-cli-macos.zip'));
    const result = spawnSync(process.execPath, [validator, root], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_OUTPUT: output },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Expected one macOS CLI archive/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
