#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { appendFileSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import process from 'node:process';

const artifactRoot = resolve(process.argv[2] ?? 'release-artifacts');
const outputFile = process.env.GITHUB_OUTPUT;
const platforms = {
  windows: join(artifactRoot, 'helion-desktop-windows'),
  macos: join(artifactRoot, 'helion-desktop-darwin'),
  linux: join(artifactRoot, 'helion-desktop-linux'),
  windowsCli: join(artifactRoot, 'helion-cli-windows'),
  macosCli: join(artifactRoot, 'helion-cli-macos'),
  linuxCli: join(artifactRoot, 'helion-cli-linux'),
};

if (!outputFile) {
  throw new Error('GITHUB_OUTPUT is required.');
}

function walkFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Release artifacts cannot contain symbolic links: ${path}`);
    }
    if (entry.isDirectory()) {
      return walkFiles(path);
    }
    if (!entry.isFile()) {
      throw new Error(`Unexpected release artifact entry: ${path}`);
    }
    return [path];
  });
}

function requireOne(files, directory, description, matches) {
  const found = files.filter(
    (path) => path.startsWith(`${directory}${sep}`) && matches.test(basename(path)),
  );
  if (found.length !== 1) {
    throw new Error(`Expected one ${description} in ${directory}; found ${found.length}.`);
  }
}

const allFiles = [];
for (const directory of Object.values(platforms)) {
  const directoryInfo = lstatSync(directory, { throwIfNoEntry: false });
  if (!directoryInfo?.isDirectory() || directoryInfo.isSymbolicLink()) {
    throw new Error(`Missing or invalid platform artifact directory: ${directory}`);
  }
  const files = walkFiles(directory);
  allFiles.push(...files);
}

for (const directory of [platforms.windows, platforms.macos, platforms.linux]) {
  requireOne(allFiles, directory, 'SPDX SBOM', /\.spdx\.json$/i);
}

requireOne(allFiles, platforms.windows, 'MSI installer', /\.msi$/i);
requireOne(allFiles, platforms.windows, 'NSIS installer', /-setup\.exe$/i);
requireOne(allFiles, platforms.macos, 'macOS DMG', /\.dmg$/i);
requireOne(allFiles, platforms.linux, 'Linux Debian package', /\.deb$/i);
requireOne(allFiles, platforms.windowsCli, 'Windows CLI archive', /^helion-cli-windows-x64\.zip$/i);
requireOne(allFiles, platforms.macosCli, 'macOS CLI archive', /^helion-cli-macos\.zip$/i);
requireOne(allFiles, platforms.linuxCli, 'Linux CLI archive', /^helion-cli-linux-x64\.tar\.gz$/i);
requireOne(allFiles, platforms.windowsCli, 'Windows npm package', /^helion-cli-windows-x64\.tgz$/);
requireOne(allFiles, platforms.macosCli, 'macOS npm package', /^helion-cli-macos-arm64\.tgz$/);
requireOne(allFiles, platforms.linuxCli, 'Linux npm package', /^helion-cli-linux-x64\.tgz$/);

const assets = allFiles
  .filter((path) =>
    /(?:\.msi|-setup\.exe|\.dmg|\.deb|\.spdx\.json|helion-cli-(?:windows-x64|macos)\.zip|helion-cli-linux-x64\.tar\.gz|\.tgz)$/i.test(
      basename(path),
    ),
  )
  .sort((left, right) => left.localeCompare(right));
if (assets.length !== 13) {
  throw new Error(
    `Expected four installers, three CLI archives, three npm packages, and three SBOMs; found ${assets.length} release assets.`,
  );
}

const names = assets.map((path) => basename(path));
if (new Set(names).size !== names.length) {
  throw new Error('Release assets must have unique basenames.');
}

const manifest = assets
  .map((path) => {
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    return `${digest}  ${basename(path)}`;
  })
  .join('\n');
const manifestPath = join(artifactRoot, 'SHA256SUMS');
writeFileSync(manifestPath, `${manifest}\n`, 'utf8');

const releaseAssets = [...assets, manifestPath].map((path) =>
  relative(process.cwd(), path).split(sep).join('/'),
);
const delimiter = 'HELION_RELEASE_ASSETS';
appendFileSync(
  outputFile,
  `RELEASE_ASSETS<<${delimiter}\n${releaseAssets.join('\n')}\n${delimiter}\n`,
  'utf8',
);
process.stdout.write(
  `Validated four installers, three CLI archives, three npm packages, and three SBOMs; wrote ${manifestPath}.\n`,
);
