import { promises as fsp } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { resolveReal } from '@helion/fs';
import { isSensitivePath } from '@helion/security';
import { policyFromEnv } from '@helion/security/policy';
import {
  type SandboxPlan,
  exec,
  pathDirectories,
  planSandbox,
  sanitizeChildEnv,
} from '@helion/shell';
import { loadSkills } from '@helion/skills';
import { load } from 'js-yaml';
import { loadExtensionContext } from './extensions.js';
import { defaultConfigDir, pathExists } from './paths.js';

export type CustomCommandFrontmatter = {
  description: string;
  agent: 'build' | 'plan' | 'general';
  model?: string;
  subtask: boolean;
};

export type CustomCommand = {
  name: string;
  filePath: string;
  source: 'user' | 'project' | 'inline';
  frontmatter: CustomCommandFrontmatter;
  body: string;
};

export type LoadedCommands = {
  commands: Map<string, CustomCommand>;
  conflicts: string[];
};

export async function loadCustomCommands(opts: {
  cwd?: string;
  configDir?: string;
  inline?: Record<string, string>;
}): Promise<LoadedCommands> {
  const cwd = opts.cwd ?? process.cwd();
  const configDir = opts.configDir ?? defaultConfigDir();
  const out: Map<string, CustomCommand> = new Map();
  const sources: Array<{ dir: string; source: 'user' | 'project' }> = [
    { dir: path.join(configDir, 'commands'), source: 'user' },
    { dir: path.join(cwd, '.helion', 'commands'), source: 'project' },
  ];

  for (const { dir, source } of sources) {
    if (await pathExists(dir)) {
      const files = await fsp.readdir(dir);
      for (const f of files) {
        if (!f.endsWith('.md')) continue;
        const fp = path.join(dir, f);
        const raw = await fsp.readFile(fp, 'utf8');
        const cmd = parseCommandFile(raw, f.replace(/\.md$/, ''), fp, source);
        if (cmd) out.set(cmd.name, cmd);
      }
    }
  }

  if (opts.inline) {
    for (const [name, raw] of Object.entries(opts.inline)) {
      const cmd = parseCommandFile(raw, name, '<inline>', 'inline');
      if (cmd) out.set(cmd.name, cmd);
    }
  }

  const conflicts: string[] = [];
  for (const name of out.keys()) {
    if (BUILTIN_NAMES.has(name)) conflicts.push(name);
  }

  // Skills and plugin commands register in the same slash namespace.
  // Real commands win name collisions (recorded as conflicts); skills
  // expand like commands (`/<skill> [args]`, `$ARGUMENTS` substitution,
  // jailed @file expansion, sandboxed shell snippets gated as for
  // project commands). Plugin files come from discovered plugins, whose
  // project-origin copies are already gated inside discovery.
  const extensions = await loadExtensionContext({ cwd, configDir });
  for (const file of extensions.pluginCommandFiles) {
    const name = path.basename(file).replace(/\.md$/, '');
    if (out.has(name)) {
      conflicts.push(name);
      continue;
    }
    const raw = await fsp.readFile(file, 'utf8').catch(() => null);
    if (!raw) continue;
    const cmd = parseCommandFile(raw, name, file, 'user');
    if (cmd) out.set(cmd.name, cmd);
  }
  const skills = await loadSkills({ cwd, configDir, extraDirs: extensions.pluginSkillDirs });
  for (const skill of skills) {
    if (out.has(skill.name)) {
      conflicts.push(skill.name);
      continue;
    }
    out.set(skill.name, {
      name: skill.name,
      filePath: skill.filePath,
      source: skill.source === 'project' ? 'project' : 'user',
      frontmatter: { description: skill.description, agent: 'general', subtask: false },
      body: skill.template,
    });
  }

  return { commands: out, conflicts };
}

const BUILTIN_NAMES = new Set([
  'help',
  'model',
  'compact',
  'clear',
  'resume',
  'sessions',
  'usage',
  'cost',
  'exit',
  'mcp',
  'doctor',
  'undo',
  'diff',
  'init',
  'share',
]);

export function parseCommandFile(
  raw: string,
  name: string,
  filePath: string,
  source: 'user' | 'project' | 'inline',
): CustomCommand | null {
  const fmMatch = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/m.exec(raw);
  if (!fmMatch) return null;
  const fmRaw = fmMatch[1] ?? '';
  const body = (fmMatch[2] ?? '').replace(/^\n+/, '');
  let fm: Partial<CustomCommandFrontmatter>;
  try {
    fm = (load(fmRaw) ?? {}) as Partial<CustomCommandFrontmatter>;
  } catch {
    return null;
  }
  if (typeof fm.description !== 'string') return null;
  const agent: CustomCommandFrontmatter['agent'] =
    fm.agent === 'build' || fm.agent === 'plan' || fm.agent === 'general' ? fm.agent : 'general';
  return {
    name,
    filePath,
    source,
    frontmatter: {
      description: fm.description,
      agent,
      ...(typeof fm.model === 'string' ? { model: fm.model } : {}),
      subtask: fm.subtask === true,
    },
    body,
  };
}

const MAX_SHELL_OUTPUT_CHARS = 256 * 1024;
const MAX_INLINE_FILE_BYTES = 512 * 1024;

export async function runShellCapture(cmd: string, cwd: string): Promise<string> {
  // Command snippets come from markdown files in the project. They run
  // inside the same OS sandbox as every other shell command; a snippet
  // that cannot be sandboxed does not run.
  let sandbox: SandboxPlan;
  try {
    sandbox = planSandbox({
      policy: policyFromEnv(),
      root: path.resolve(cwd),
      command: cmd,
      toolPaths: pathDirectories(),
    });
  } catch (err) {
    // The snippet is not run. The refusal is shown in the rendered text,
    // which goes into the prompt — a thrown error would lose the
    // surrounding command.
    return `[shell refused: ${err instanceof Error ? err.message : String(err)}]`;
  }
  // `exec` runs the command through the sandbox plan and owns the timeout,
  // the process-tree kill and the output cap.
  const result = await exec(cmd, {
    cwd,
    sandbox,
    timeoutMs: 30_000,
    maxOutputBytes: MAX_SHELL_OUTPUT_CHARS,
    // Command snippets come from markdown files; children must not inherit
    // API keys and tokens the way the bash tool's children do not.
    env: sanitizeChildEnv(process.env as Record<string, string | undefined>),
  });
  const stdout = result.stdout;
  if (result.exitCode === 0) {
    return result.truncated ? `${stdout}\n[output truncated at 256KB]` : stdout;
  }
  throw new Error(`shell command failed (${result.exitCode}): ${result.stderr || result.stdout}`);
}

export type RenderedCommand = {
  text: string;
  agent: 'build' | 'plan' | 'general';
  model: string | undefined;
  subtask: boolean;
};

export async function renderCommand(
  cmd: CustomCommand,
  args: string,
  cwd: string,
): Promise<RenderedCommand> {
  let text = cmd.body;
  text = text.replace(/\$ARGUMENTS\b/g, args);
  text = text.replace(/\$(\d+)\b/g, (_, n: string) => {
    const idx = Number.parseInt(n, 10) - 1;
    const parts = args.split(/\s+/);
    return parts[idx] ?? '';
  });
  const shellMatches = [...text.matchAll(/!`([^`]+)`/g)];
  if (shellMatches.length > 0) {
    // Project-supplied markdown must not execute shell during rendering by
    // default — that is pre-prompt RCE from a cloned repo. Opt in explicitly
    // via an explicit operator setting.
    const allowProjectShell =
      cmd.source === 'user' || process.env.HELION_ALLOW_PROJECT_SHELL === '1';
    for (const m of shellMatches) {
      if (!allowProjectShell) {
        text = text.replace(m[0], '[shell execution disabled for project commands]');
        continue;
      }
      const snippet = m[1] ?? '';
      const out = await runShellCapture(snippet, cwd);
      text = text.replace(m[0], out.trim());
    }
  }
  const fileMatches = [...text.matchAll(/(^|\s)@([^\s]+)/g)];
  for (const m of fileMatches) {
    const rel = m[2] ?? '';
    // Reason precedence (L1): a sensitive-shaped name is reported as
    // sensitive even when it also sits outside the workspace — both
    // refuse the content, and the more specific reason must not depend
    // on platform path resolution order. The content never reaches the
    // prompt under either label.
    if (isSensitivePath(rel)) {
      text = text.replace(m[0], `${m[1] ?? ''}@${rel} [sensitive file omitted]`);
      continue;
    }
    // Real-path jail: resolve symlinks and reject anything outside the
    // workspace — a lexical check alone lets an in-workspace symlink pull
    // `.env` or `~/.ssh/id_rsa` straight into the prompt.
    let fp: string;
    try {
      fp = await resolveReal(rel, cwd, { allowAbsolute: true });
    } catch {
      // resolveReal also refuses symlink aliases; an alias pointing at a
      // sensitive target is a sensitive omission, not merely outside.
      let sensitiveAlias = false;
      try {
        const realTarget = await fsp.realpath(path.resolve(cwd, rel));
        const targetRel = path.relative(path.resolve(cwd), realTarget);
        sensitiveAlias = isSensitivePath(targetRel) || isSensitivePath(path.basename(realTarget));
      } catch {
        sensitiveAlias = false;
      }
      text = text.replace(
        m[0],
        `${m[1] ?? ''}@${rel} [${sensitiveAlias ? 'sensitive file omitted' : 'outside workspace'}]`,
      );
      continue;
    }
    const realRelative = path.relative(path.resolve(cwd), fp);
    if (isSensitivePath(realRelative)) {
      text = text.replace(m[0], `${m[1] ?? ''}@${rel} [sensitive file omitted]`);
      continue;
    }
    if (await pathExists(fp)) {
      const stat = await fsp.stat(fp);
      if (stat.size > MAX_INLINE_FILE_BYTES) {
        text = text.replace(m[0], `${m[1] ?? ''}@${rel} [file larger than 512KB]`);
        continue;
      }
      const content = await fsp.readFile(fp, 'utf8');
      const inline = `\n\n----- ${m[2]} -----\n${content}\n----- end ${m[2]} -----\n`;
      text = text.replace(m[0], `${m[1] ?? ''}${inline}`);
    }
  }
  return {
    text: text.trim(),
    agent: cmd.frontmatter.agent,
    ...(cmd.frontmatter.model !== undefined
      ? { model: cmd.frontmatter.model }
      : { model: undefined }),
    subtask: cmd.frontmatter.subtask,
  };
}
