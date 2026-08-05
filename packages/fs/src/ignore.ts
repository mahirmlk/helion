import { promises as fsp } from 'node:fs';
import path from 'node:path';
import ignore from 'ignore';
import { normalizeRelative } from './path-jail.js';

export type FileEntry = {
  path: string;
  isDirectory: boolean;
  isFile: boolean;
  isSymlink: boolean;
};

export type ListOptions = {
  ignore?: string[];
  includeHidden?: boolean;
  maxDepth?: number;
};

export class IgnoreMatcher {
  private readonly ig: ReturnType<typeof ignore>;

  constructor(rules: string[] = []) {
    this.ig = ignore();
    if (rules.length > 0) this.ig.add(rules);
  }

  add(rules: string[]): this {
    if (rules.length > 0) this.ig.add(rules);
    return this;
  }

  static async fromProject(root: string): Promise<IgnoreMatcher> {
    const rules: string[] = [];
    let current = path.resolve(root);
    const rootAbs = current;
    while (true) {
      const gitignorePath = path.join(current, '.gitignore');
      try {
        const content = await fsp.readFile(gitignorePath, 'utf8');
        const relBase = path.relative(rootAbs, current) || '.';
        for (const line of content.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (trimmed === '' || trimmed.startsWith('#')) continue;
          rules.push(relBase === '.' ? trimmed : `${relBase}/${trimmed}`);
        }
      } catch {}
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    return new IgnoreMatcher(rules);
  }

  ignores(absolutePath: string, root: string, isDirectory: boolean): boolean {
    const rel = normalizeRelative(path.relative(root, absolutePath));
    if (rel === '' || rel === '.') return false;
    return this.ig.ignores(rel) || (isDirectory && this.ig.ignores(`${rel}/`));
  }
}

export async function readGitignoreAt(dir: string): Promise<string | null> {
  try {
    return await fsp.readFile(path.join(dir, '.gitignore'), 'utf8');
  } catch {
    return null;
  }
}

export function defaultIgnoreRules(): string[] {
  return [
    '.git',
    'node_modules',
    'dist',
    'build',
    'out',
    '.next',
    '.nuxt',
    '.cache',
    '.DS_Store',
    'coverage',
    '.tsbuildinfo',
  ];
}
