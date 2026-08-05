import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type PluginManifest = {
  name: string;
  version: string;
  description?: string;
  commands?: string[];
  subagents?: string[];
  skills?: string[];
  hooks?: {
    'pre-tool-call'?: string;
    'post-tool-call'?: string;
    'pre-edit'?: string;
    'post-edit'?: string;
  };
};

export type Plugin = {
  manifest: PluginManifest;
  rootPath: string;
};

export async function loadPlugin(rootPath: string): Promise<Plugin | null> {
  const file = path.join(rootPath, 'plugin.json');
  try {
    const raw = await fsp.readFile(file, 'utf8');
    const manifest = JSON.parse(raw) as PluginManifest;
    if (!manifest.name || !manifest.version) return null;
    return { manifest, rootPath };
  } catch {
    return null;
  }
}

export async function discoverPlugins(
  opts: {
    cwd?: string;
    configDir?: string;
  } = {},
): Promise<Plugin[]> {
  const cwd = opts.cwd ?? process.cwd();
  const configDir = opts.configDir ?? path.join(os.homedir(), '.config', 'helion');
  const out: Plugin[] = [];
  for (const dir of [path.join(configDir, 'plugins'), path.join(cwd, '.helion', 'plugins')]) {
    if (!(await fileExists(dir))) continue;
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const p = await loadPlugin(path.join(dir, e.name));
      if (p) out.push(p);
    }
  }
  return out;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}
