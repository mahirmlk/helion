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

export function projectHash(cwd: string): string {
  let h = 0;
  const norm = path.resolve(cwd);
  for (let i = 0; i < norm.length; i++) {
    h = (h * 31 + norm.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(36);
}

export function projectSessionsDir(cwd: string, dataDir: string = defaultDataDir()): string {
  return path.join(sessionsDir(dataDir), projectHash(cwd));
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
