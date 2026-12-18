import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { HookConfig } from '@helion/hooks';
import { type Plugin, discoverPlugins } from '@helion/plugins';
import { defaultConfigDir } from './paths.js';

/**
 * Product wiring for user extensions: plugins, hooks, skills, subagents.
 *
 * Trust model (mirrors MCP/permissions):
 *   - User config (`<configDir>/`) is the operator's own — trusted.
 *   - Plugins from the user config dir contribute hooks, skills,
 *     subagent definitions, and commands.
 *   - Project files (`.helion/hooks.json`) are inert unless the operator
 *     opts in with `HELION_ALLOW_PROJECT_HOOKS=1`; project plugins are
 *     gated by `HELION_ALLOW_PROJECT_PLUGINS=1` inside `discoverPlugins`.
 *   - Hook commands always run inside the OS sandbox (see @helion/hooks);
 *     a hook that cannot be sandboxed does not run.
 */
export type ExtensionContext = {
  plugins: Plugin[];
  hookConfig: HookConfig;
  pluginSkillDirs: string[];
  pluginSubagentDirs: string[];
  pluginCommandFiles: string[];
};

const HOOK_KEYS = ['pre-tool-call', 'post-tool-call', 'pre-edit', 'post-edit'] as const;
let warnedProjectHooks = false;

async function readHookFile(file: string): Promise<HookConfig> {
  let raw: string;
  try {
    raw = await fsp.readFile(file, 'utf8');
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as NodeJS.ErrnoException).code === 'ENOENT'
    ) {
      return {};
    }
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch (err) {
    throw new Error(
      `failed to parse hook config ${file}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`hook config ${file} must be an object`);
  }
  const out: HookConfig = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!(HOOK_KEYS as readonly string[]).includes(key)) {
      throw new Error(
        `hook config ${file} has unknown hook "${key}" (expected one of ${HOOK_KEYS.join(', ')})`,
      );
    }
    if (typeof value !== 'string' || value.length === 0 || value.length > 8192) {
      throw new Error(`hook config ${file}: "${key}" must be a non-empty string up to 8192 chars`);
    }
    out[key as (typeof HOOK_KEYS)[number]] = value;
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

/** Resolve a manifest name to `<root>/<name><ext>` or `<root>/<subdir>/<name><ext>`. */
async function resolvePluginFile(
  plugin: Plugin,
  name: string,
  extension: string,
  subdir: string,
): Promise<string | null> {
  for (const candidate of [
    path.join(plugin.rootPath, `${name}${extension}`),
    path.join(plugin.rootPath, subdir, `${name}${extension}`),
  ]) {
    if (await fileExists(candidate)) return candidate;
  }
  return null;
}

export async function loadExtensionContext(opts: {
  cwd: string;
  configDir?: string;
}): Promise<ExtensionContext> {
  const cwd = path.resolve(opts.cwd);
  const configDir = opts.configDir ?? defaultConfigDir();
  const plugins = await discoverPlugins({ cwd, configDir });

  const hookConfig: HookConfig = { ...(await readHookFile(path.join(configDir, 'hooks.json'))) };
  for (const plugin of plugins) {
    if (plugin.manifest.hooks) Object.assign(hookConfig, plugin.manifest.hooks);
  }
  const projectHooksPath = path.join(cwd, '.helion', 'hooks.json');
  if (await fileExists(projectHooksPath)) {
    if (process.env.HELION_ALLOW_PROJECT_HOOKS === '1') {
      Object.assign(hookConfig, await readHookFile(projectHooksPath));
    } else if (!warnedProjectHooks) {
      warnedProjectHooks = true;
      process.stderr.write(
        'helion: project hooks (.helion/hooks.json) are ignored; set HELION_ALLOW_PROJECT_HOOKS=1 to enable hooks from the project\n',
      );
    }
  }

  const pluginSkillDirs: string[] = [];
  const pluginSubagentDirs: string[] = [];
  const pluginCommandFiles: string[] = [];
  for (const plugin of plugins) {
    for (const name of plugin.manifest.skills ?? []) {
      const file = await resolvePluginFile(plugin, name, '.md', 'skills');
      if (file) {
        const dir = path.dirname(file);
        if (!pluginSkillDirs.includes(dir)) pluginSkillDirs.push(dir);
      }
    }
    for (const name of plugin.manifest.subagents ?? []) {
      const file = await resolvePluginFile(plugin, name, '.json', 'agents');
      if (file) {
        const dir = path.dirname(file);
        if (!pluginSubagentDirs.includes(dir)) pluginSubagentDirs.push(dir);
      }
    }
    for (const name of plugin.manifest.commands ?? []) {
      const file = await resolvePluginFile(plugin, name, '.md', 'commands');
      if (file && !pluginCommandFiles.includes(file)) pluginCommandFiles.push(file);
    }
  }

  return { plugins, hookConfig, pluginSkillDirs, pluginSubagentDirs, pluginCommandFiles };
}
