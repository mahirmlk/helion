import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { isSensitivePath, redactSecrets } from '@helion/security';
import type { SessionRecord } from '@helion/sessions';
import { redactSessionMessages } from './session-redaction.js';

export const SHARE_FORMAT_VERSION = 1;

export type ShareMetadata = {
  id: string;
  model: string;
  cwd: string;
  createdAt: number;
  updatedAt: number;
  helionVersion: string;
};

export type ShareManifest = {
  format: 'helion-session';
  version: number;
  generatedAt: number;
};

export type ShareFile = {
  manifest: ShareManifest;
  metadata: ShareMetadata;
  messages: SessionRecord['messages'];
  journal: SessionRecord['fileJournal'];
  compactions: SessionRecord['compactionEvents'];
};

export function buildShareFile(record: SessionRecord, helionVersion: string): ShareFile {
  return {
    manifest: {
      format: 'helion-session',
      version: SHARE_FORMAT_VERSION,
      generatedAt: Date.now(),
    },
    metadata: {
      id: redactSecrets(record.metadata.id).text,
      model: redactSecrets(record.metadata.model).text,
      cwd: redactSecrets(record.metadata.cwd).text,
      createdAt: record.metadata.createdAt,
      updatedAt: record.metadata.updatedAt,
      helionVersion,
    },
    messages: redactSessionMessages(record.messages),
    journal: record.fileJournal
      .filter((entry) => !isSensitivePath(entry.path))
      .map((entry) => ({
        ...entry,
        content: redactSecrets(entry.content).text,
        ...(entry.nextContent !== undefined
          ? { nextContent: redactSecrets(entry.nextContent).text }
          : {}),
      })),
    compactions: record.compactionEvents.map((event) => ({
      ...event,
      summary: redactSecrets(event.summary).text,
    })),
  };
}

export function exportShareFile(share: ShareFile): string {
  return JSON.stringify(share, null, 2);
}

export function parseShareFile(raw: string): ShareFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Not a valid helion share file (unparseable JSON)');
  }
  const share = parsed as ShareFile;
  if (
    !share ||
    typeof share !== 'object' ||
    share.manifest?.format !== 'helion-session' ||
    share.manifest.version !== SHARE_FORMAT_VERSION
  ) {
    throw new Error('Not a valid helion share file (bad manifest)');
  }
  return share;
}

export async function packShareTarGz(share: ShareFile, outPath: string): Promise<string> {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-share-'));
  try {
    await fsp.writeFile(path.join(tmpDir, 'session.json'), exportShareFile(share), 'utf8');
    const fileName = `helion-session-${share.metadata.id}.tar.gz`;
    const finalPath = outPath ?? path.join(process.cwd(), fileName);
    await tarGzDir(tmpDir, finalPath);
    return finalPath;
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
}

function tarGzDir(srcDir: string, outFile: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tar = spawn('tar', ['czf', outFile, '-C', srcDir, 'session.json'], {
      windowsHide: true,
    });
    let stderr = '';
    tar.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    tar.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`tar failed (${code}): ${stderr}`));
    });
    tar.on('error', reject);
  });
}

export async function unpackShareTarGz(archivePath: string): Promise<ShareFile> {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-import-'));
  try {
    await untarGz(archivePath, tmpDir);
    const raw = await fsp.readFile(path.join(tmpDir, 'session.json'), 'utf8');
    return parseShareFile(raw);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
}

function untarGz(archive: string, dest: string): Promise<void> {
  // A crafted archive can carry `../` or absolute members that tar would
  // extract outside `dest` (arbitrary file write). List first, validate every
  // member name, and only then extract.
  return listTarMembers(archive).then((members) => {
    assertSafeMemberNames(members);
    return extractTar(archive, dest);
  });
}

function listTarMembers(archive: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const tar = spawn('tar', ['-tzf', archive], { windowsHide: true });
    let out = '';
    let stderr = '';
    tar.stdout.on('data', (d: Buffer) => {
      out += d.toString('utf8');
    });
    tar.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    tar.on('close', (code) => {
      if (code === 0) {
        resolve(
          out
            .split('\n')
            .map((s) => s.trim())
            .filter((s) => s.length > 0),
        );
      } else {
        reject(new Error(`tar failed (${code}): ${stderr}`));
      }
    });
    tar.on('error', reject);
  });
}

/** Rejects member names that would extract outside the destination. */
export function assertSafeMemberNames(members: readonly string[]): void {
  for (const name of members) {
    const normalized = name.replace(/\\/g, '/');
    if (normalized.length === 0) {
      throw new Error('refusing to extract archive with empty member name');
    }
    if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
      throw new Error(`refusing to extract archive with absolute member path: ${name}`);
    }
    if (normalized.split('/').includes('..')) {
      throw new Error(`refusing to extract archive with path traversal member: ${name}`);
    }
  }
}

function extractTar(archive: string, dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tar = spawn('tar', ['xzf', archive, '-C', dest], { windowsHide: true });
    let stderr = '';
    tar.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    tar.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`tar failed (${code}): ${stderr}`));
    });
    tar.on('error', reject);
  });
}
