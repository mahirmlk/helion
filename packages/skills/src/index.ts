import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type Skill = {
  name: string;
  description: string;
  template: string;
  filePath: string;
  source: 'user' | 'project' | 'builtin';
};

export type SkillFrontmatter = {
  description: string;
  template: string;
};

export function parseSkillFile(raw: string): SkillFrontmatter | null {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/m.exec(raw);
  if (!m) return null;
  const head = m[1] ?? '';
  const body = (m[2] ?? '').replace(/^\n+/, '');
  const desc = /^description:\s*(.*)$/m.exec(head);
  if (!desc) return null;
  return {
    description: desc[1]?.trim() ?? '',
    template: body,
  };
}

function builtinSkillsDir(): string {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    return path.join(here, '..', 'builtin');
  } catch {
    return path.join(__dirname, '..', 'builtin');
  }
}

export async function loadSkills(
  opts: { cwd?: string; configDir?: string; extraDirs?: readonly string[] } = {},
): Promise<Skill[]> {
  const cwd = opts.cwd ?? process.cwd();
  const configDir = opts.configDir ?? path.join(os.homedir(), '.config', 'helion');
  const out: Skill[] = [];
  for (const { dir, source } of [
    { dir: builtinSkillsDir(), source: 'builtin' as const },
    { dir: path.join(configDir, 'skills'), source: 'user' as const },
    { dir: path.join(cwd, '.helion', 'skills'), source: 'project' as const },
    ...(opts.extraDirs ?? []).map((dir) => ({ dir, source: 'user' as const })),
  ]) {
    if (!(await fileExists(dir))) continue;
    const files = await fsp.readdir(dir);
    for (const f of files) {
      if (!f.endsWith('.md')) continue;
      const fp = path.join(dir, f);
      const raw = await fsp.readFile(fp, 'utf8');
      const parsed = parseSkillFile(raw);
      if (!parsed) continue;
      out.push({
        name: f.replace(/\.md$/, ''),
        description: parsed.description,
        template: parsed.template,
        filePath: fp,
        source,
      });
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
