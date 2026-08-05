import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  'import',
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

export async function runShellCapture(cmd: string, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const isWin = process.platform === 'win32';
    const child = isWin
      ? spawn('cmd.exe', ['/d', '/s', '/c', cmd], { cwd, windowsHide: true })
      : spawn('/bin/sh', ['-c', cmd], { cwd });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill(), 30_000);
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error(`shell command failed (${code}): ${stderr || stdout}`));
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    void os;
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
  for (const m of shellMatches) {
    const snippet = m[1] ?? '';
    const out = await runShellCapture(snippet, cwd);
    text = text.replace(m[0], out.trim());
  }
  const fileMatches = [...text.matchAll(/(^|\s)@([^\s]+)/g)];
  for (const m of fileMatches) {
    const fp = path.resolve(cwd, m[2] ?? '');
    if (await pathExists(fp)) {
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
