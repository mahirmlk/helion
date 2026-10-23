import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { repoRoot } from './git.js';
import type { RunArtifact } from './types.js';

export type ArtifactLocation = {
  dir: string;
  file: string;
};

export function defaultArtifactDir(suite: string): string {
  return path.join(repoRoot, 'evals', 'artifacts', suite);
}

export function artifactFileName(
  artifact: Pick<RunArtifact, 'started_at' | 'helion' | 'suite'>,
): string {
  const stamp = artifact.started_at.replace(/[:.]/g, '-').replace('T', '_').replace('Z', '');
  const dirty = artifact.helion.git_dirty ? '-dirty' : '';
  return `${stamp}-${artifact.helion.git_sha.slice(0, 12)}${dirty}-${artifact.suite.id}.json`;
}

export async function writeArtifact(
  artifact: RunArtifact,
  opts: { dir?: string; fileName?: string } = {},
): Promise<ArtifactLocation> {
  const dir = opts.dir ?? defaultArtifactDir(artifact.suite.id);
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, opts.fileName ?? artifactFileName(artifact));
  await fsp.writeFile(file, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
  return { dir, file };
}

export async function readArtifact(file: string): Promise<RunArtifact> {
  const raw = await fsp.readFile(file, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (!isArtifact(parsed)) throw new Error(`not a Helion evaluation artifact: ${file}`);
  return parsed;
}

export function isArtifact(value: unknown): value is RunArtifact {
  if (!isRecord(value)) return false;
  return (
    value.schema_version === 1 &&
    isRecord(value.suite) &&
    typeof value.suite.id === 'string' &&
    Array.isArray(value.cases) &&
    isRecord(value.summary) &&
    typeof value.summary.total === 'number'
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
