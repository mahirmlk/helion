import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathExists } from '../lib/paths.js';

export type InitSummary = {
  rootPath: string;
  totalFiles: number;
  topLevelDirs: string[];
  languages: Record<string, number>;
  tooling: string[];
  recentCommits: string;
};

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  '.next',
  'coverage',
  '.turbo',
]);
const EXT_TO_LANG: Record<string, string> = {
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.js': 'JavaScript',
  '.jsx': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.py': 'Python',
  '.go': 'Go',
  '.rs': 'Rust',
  '.swift': 'Swift',
  '.java': 'Java',
  '.kt': 'Kotlin',
  '.rb': 'Ruby',
  '.c': 'C',
  '.h': 'C',
  '.cpp': 'C++',
  '.hpp': 'C++',
  '.cs': 'C#',
  '.php': 'PHP',
  '.sh': 'Shell',
  '.bash': 'Shell',
  '.md': 'Markdown',
  '.json': 'JSON',
  '.yaml': 'YAML',
  '.yml': 'YAML',
  '.toml': 'TOML',
};

const TOOL_FILES = new Set([
  'package.json',
  'tsconfig.json',
  'biome.json',
  'vitest.config.ts',
  'jest.config.js',
  'Cargo.toml',
  'go.mod',
  'pyproject.toml',
  'requirements.txt',
  'Gemfile',
  'build.gradle',
  'build.gradle.kts',
  'composer.json',
  'CMakeLists.txt',
  'Makefile',
]);

export async function summarizeProject(cwd: string): Promise<InitSummary> {
  const rootPath = path.resolve(cwd);
  const topLevelDirs: string[] = [];
  const languages: Record<string, number> = {};
  const tooling: string[] = [];
  let totalFiles = 0;

  const entries = await fsp.readdir(rootPath, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) topLevelDirs.push(e.name);
    } else if (e.isFile()) {
      tooling.push(e.name);
      const ext = path.extname(e.name);
      if (ext) {
        const lang = EXT_TO_LANG[ext];
        if (lang) languages[lang] = (languages[lang] ?? 0) + 1;
      }
      totalFiles += 1;
    }
  }

  tooling.length = 0;
  for (const tf of TOOL_FILES) {
    if (await pathExists(path.join(rootPath, tf))) tooling.push(tf);
  }

  const recentCommits = await runGitLog(rootPath);

  return {
    rootPath,
    totalFiles,
    topLevelDirs: topLevelDirs.sort().slice(0, 20),
    languages,
    tooling,
    recentCommits,
  };
}

function runGitLog(cwd: string): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn('git', ['log', '--oneline', '-20'], { cwd, windowsHide: true });
    let out = '';
    child.stdout.on('data', (d: Buffer) => {
      out += d.toString('utf8');
    });
    child.on('close', () => resolve(out.trim()));
    child.on('error', () => resolve(''));
  });
}

export function renderSummary(summary: InitSummary): string {
  const langLines = Object.entries(summary.languages)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `  - ${k}: ${v}`)
    .join('\n');
  const toolingLines =
    summary.tooling.length > 0
      ? summary.tooling.map((t) => `  - ${t}`).join('\n')
      : '  (none detected)';
  const dirs =
    summary.topLevelDirs.length > 0
      ? summary.topLevelDirs.map((d) => `  - ${d}`).join('\n')
      : '  (empty)';
  return [
    `# ${path.basename(summary.rootPath)}`,
    '',
    `- ${summary.totalFiles} files (top-level)`,
    '',
    '## Languages',
    langLines || '  (none detected)',
    '',
    '## Top-level directories',
    dirs,
    '',
    '## Tooling',
    toolingLines,
    '',
    '## Recent commits',
    summary.recentCommits || '  (no git history)',
    '',
  ].join('\n');
}

export function renderAgentsMd(summary: InitSummary, agentBlurb: string): string {
  const head = renderSummary(summary);
  return [head, '## Agent guidance', '', agentBlurb.trim(), ''].join('\n');
}

export async function writeAgentsMd(cwd: string, content: string): Promise<string> {
  const dir = path.join(cwd, '.helion');
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'AGENTS.md');
  await fsp.writeFile(file, content, 'utf8');
  return file;
}

void process;
