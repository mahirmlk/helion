import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { resolveReal } from '@helion/fs';
import { policyFromEnv } from '@helion/security';
import { type SandboxPlan, pathDirectories, planSandbox, sanitizeChildEnv } from '@helion/shell';
import { load } from 'js-yaml';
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
  return new Promise((resolve, reject) => {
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
    const child = spawn(sandbox.command, sandbox.args, {
      cwd,
      windowsHide: true,
      // Command snippets come from markdown files; children must not
      // inherit API keys and tokens the way the bash tool's children
      // do not.
      env: sanitizeChildEnv(process.env as Record<string, string | undefined>),
    });
    let stdout = '';
    let stderr = '';
    let truncated = false;
    const append = (slot: 'out' | 'err', d: Buffer): void => {
      const text = d.toString('utf8');
      if (slot === 'out') {
        if (stdout.length < MAX_SHELL_OUTPUT_CHARS) stdout += text;
        else truncated = true;
      } else if (stderr.length < MAX_SHELL_OUTPUT_CHARS) {
        stderr += text;
      }
    };
    const timer = setTimeout(() => child.kill(), 30_000);
    child.stdout.on('data', (d: Buffer) => append('out', d));
    child.stderr.on('data', (d: Buffer) => append('err', d));
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve(truncated ? `${stdout}\n[output truncated at 256KB]` : stdout);
      } else {
        reject(new Error(`shell command failed (${code}): ${stderr || stdout}`));
      }
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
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
    // (same convention as HELION_ALLOW_PROJECT_MCP).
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
    // Real-path jail: resolve symlinks and reject anything outside the
    // workspace — a lexical check alone lets an in-workspace symlink pull
    // `.env` or `~/.ssh/id_rsa` straight into the prompt.
    let fp: string;
    try {
      fp = await resolveReal(rel, cwd, { allowAbsolute: true });
    } catch {
      text = text.replace(m[0], `${m[1] ?? ''}@${rel} [outside workspace]`);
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
