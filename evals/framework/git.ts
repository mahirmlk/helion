import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import type { ArtifactHelion } from './types.js';

export const repoRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

export function gitSha(cwd = repoRoot): string {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.status !== 0) return 'unknown';
  return (result.stdout ?? '').trim() || 'unknown';
}

export function gitDirty(cwd = repoRoot): boolean {
  const result = spawnSync('git', ['status', '--porcelain'], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.status !== 0) return false;
  return (result.stdout ?? '').trim().length > 0;
}

export function helionVersion(cwd = repoRoot): string {
  try {
    const raw = readFileSync(path.join(cwd, 'package.json'), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed) && typeof parsed.version === 'string') return parsed.version;
  } catch {
    // A missing package.json is not a reason to fail an evaluation.
  }
  return 'unknown';
}

export function helionMetadata(cwd = repoRoot): ArtifactHelion {
  return {
    version: helionVersion(cwd),
    git_sha: gitSha(cwd),
    git_dirty: gitDirty(cwd),
    platform: process.platform,
    arch: process.arch,
    node: process.version,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
