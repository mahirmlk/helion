import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function defaultDataDir(): string {
  if (process.env.HELION_DATA_DIR) return process.env.HELION_DATA_DIR;
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appdata, 'helion');
  }
  if (process.env.XDG_DATA_HOME) return path.join(process.env.XDG_DATA_HOME, 'helion');
  return path.join(os.homedir(), '.local', 'share', 'helion');
}

export function defaultConfigDir(): string {
  if (process.env.HELION_CONFIG_DIR) return process.env.HELION_CONFIG_DIR;
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appdata, 'helion');
  }
  if (process.env.XDG_CONFIG_HOME) return path.join(process.env.XDG_CONFIG_HOME, 'helion');
  return path.join(os.homedir(), '.config', 'helion');
}

export function sessionsDir(dataDir: string = defaultDataDir()): string {
  return path.join(dataDir, 'sessions');
}

/**
 * Collision-resistant project identity: the first 16 hex chars (64 bits)
 * of SHA-256 over the normalized absolute workspace path. The previous
 * 32-bit string hash collided readily across projects, which could share
 * a sessions directory between unrelated workspaces.
 */
export function projectHash(cwd: string): string {
  const norm = normalizedWorkspacePath(cwd);
  return createHash('sha256').update(norm).digest('hex').slice(0, 16);
}

/** The pre-migration 32-bit hash, kept only to locate legacy session dirs. */
export function legacyProjectHash(cwd: string): string {
  let h = 0;
  const norm = path.resolve(cwd);
  for (let i = 0; i < norm.length; i++) {
    h = (h * 31 + norm.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(36);
}

function normalizedWorkspacePath(cwd: string): string {
  const resolved = path.resolve(cwd);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function projectSessionsDir(cwd: string, dataDir: string = defaultDataDir()): string {
  return path.join(sessionsDir(dataDir), projectHash(cwd));
}

export function legacyProjectSessionsDir(
  cwd: string,
  dataDir: string = defaultDataDir(),
): string {
  return path.join(sessionsDir(dataDir), legacyProjectHash(cwd));
}

/**
 * The sessions directory to open, migrating a legacy-hash directory on
 * first use: when only the legacy directory exists it is renamed to the
 * new-hash directory (atomic on the same filesystem), so existing
 * sessions carry over without mixing stores. When both exist the new
 * store is authoritative and the legacy directory is left untouched on
 * disk (never deleted, never merged — merging two SQLite stores is not
 * attempted). Concurrent migrations race on the rename; the loser sees
 * the source gone and simply uses the migrated directory.
 */
export function ensureProjectSessionsDir(
  cwd: string,
  dataDir: string = defaultDataDir(),
): string {
  const dir = projectSessionsDir(cwd, dataDir);
  const legacyDir = legacyProjectSessionsDir(cwd, dataDir);
  if (legacyDir !== dir && existsSync(legacyDir) && !existsSync(dir)) {
    try {
      mkdirSync(path.dirname(dir), { recursive: true });
      renameSync(legacyDir, dir);
    } catch {
      // Another process migrated first, or the rename is not permitted
      // here: fall through and let the store create/use the new dir.
    }
  }
  return dir;
}

export function workspaceLeaseDir(dataDir: string = defaultDataDir()): string {
  return path.join(dataDir, 'workspace-leases');
}

export function modelsConfigPath(configDir: string = defaultConfigDir()): string {
  return path.join(configDir, 'models.yaml');
}

export function permissionsPath(cwd: string): string {
  return path.join(cwd, 'permissions.json');
}

export function permissionsLocalPath(cwd: string): string {
  return path.join(cwd, '.helion', 'permissions.local.json');
}

export async function pathExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}
