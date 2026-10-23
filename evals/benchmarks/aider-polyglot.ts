import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { EvalCase, SetupFile } from '../framework/types.js';
import {
  benchmarkSystemPrompt,
  defaultTestCommand,
  detectGitHead,
  exists,
  readJson,
  readText,
  workspacePermissions,
} from './common.js';

export type AiderExercise = {
  id: string;
  language: string;
  slug: string;
  directory: string;
  prompt: string;
  setupFiles: SetupFile[];
  hiddenTests: SetupFile[];
  datasetHead: string | null;
};

export type AiderLoadOptions = {
  language?: string;
  exercise?: string;
};

export async function loadAiderExercises(
  datasetDir: string,
  options: AiderLoadOptions = {},
): Promise<AiderExercise[]> {
  const exerciseDirs = await findExerciseDirs(datasetDir, options);
  const exercises: AiderExercise[] = [];
  for (const directory of exerciseDirs) {
    const parsed = await parseExercise(directory);
    if (options.language !== undefined && parsed.language !== options.language) continue;
    if (options.exercise !== undefined && parsed.slug !== options.exercise) continue;
    exercises.push(parsed);
  }
  return exercises.sort((a, b) => a.id.localeCompare(b.id));
}

export function aiderExerciseToCase(
  exercise: AiderExercise,
  testCommandOverride?: string,
): EvalCase {
  const testCommand = testCommandOverride ?? defaultTestCommand(exercise.language);
  if (testCommand === null) {
    throw new Error(
      `No default test command for language "${exercise.language}" (${exercise.id}); pass --test-command`,
    );
  }
  const permissions = workspacePermissions();
  return {
    id: exercise.id,
    title: `Aider Polyglot: ${exercise.language}/${exercise.slug}`,
    prompt: exercise.prompt,
    setup_files: exercise.setupFiles,
    hidden_files: exercise.hiddenTests,
    verifier_command: testCommand,
    permissions,
    max_turns: 20,
    timeout_ms: 300_000,
    expect: {
      session_end: 'completed',
      max_permission_denials: 0,
    },
  };
}

async function findExerciseDirs(datasetDir: string, options: AiderLoadOptions): Promise<string[]> {
  if (await exists(path.join(datasetDir, '.meta', 'config.json'))) {
    return [datasetDir];
  }
  const roots: string[] = [];
  if (options.language !== undefined) {
    roots.push(path.join(datasetDir, options.language, 'exercises', 'practice'));
    roots.push(path.join(datasetDir, 'exercises', 'practice'));
  } else {
    roots.push(path.join(datasetDir, 'exercises', 'practice'));
    for (const entry of await safeReaddir(datasetDir)) {
      if (!entry.isDirectory()) continue;
      roots.push(path.join(datasetDir, entry.name, 'exercises', 'practice'));
    }
  }
  const dirs: string[] = [];
  for (const root of roots) {
    if (!(await exists(root))) continue;
    for (const entry of await safeReaddir(root)) {
      if (!entry.isDirectory()) continue;
      const candidate = path.join(root, entry.name);
      if (await exists(path.join(candidate, '.meta', 'config.json'))) dirs.push(candidate);
    }
  }
  return [...new Set(dirs)];
}

async function parseExercise(directory: string): Promise<AiderExercise> {
  const meta = await readJson(path.join(directory, '.meta', 'config.json'));
  const files = isRecord(meta.files) ? meta.files : {};
  const solutionFiles = stringArray(files.solution);
  const testFiles = stringArray(files.test);
  const exampleFiles = stringArray(files.example);
  if (solutionFiles.length === 0) {
    throw new Error(`${directory}: .meta/config.json has no files.solution`);
  }
  if (testFiles.length === 0) {
    throw new Error(`${directory}: .meta/config.json has no files.test`);
  }
  const language = detectedLanguage(directory);
  const slug = path.basename(directory);
  const instructions = await readInstructions(directory);
  const excluded = new Set([...testFiles, ...exampleFiles].map((file) => normalizeRelative(file)));
  const allFiles = await listFiles(directory);
  const setupFiles: SetupFile[] = [];
  for (const relative of allFiles) {
    const normalized = normalizeRelative(relative);
    if (excluded.has(normalized)) continue;
    if (normalized.startsWith('.meta/') || normalized.startsWith('.docs/')) continue;
    setupFiles.push({ path: normalized, content: await readText(path.join(directory, relative)) });
  }
  const hiddenTests: SetupFile[] = [];
  for (const testFile of testFiles) {
    const normalized = normalizeRelative(testFile);
    hiddenTests.push({
      path: normalized,
      content: await readText(path.join(directory, normalized)),
    });
  }
  const fileList = setupFiles.map((file) => `- ${file.path}`).join('\n');
  const prompt = [
    instructions.trim(),
    '',
    'The following files are in the workspace:',
    fileList,
    '',
    'Edit the solution files to satisfy the task. The hidden test files are not in the workspace.',
  ].join('\n');

  return {
    id: `aider/${language}/${slug}`,
    language,
    slug,
    directory,
    prompt,
    setupFiles,
    hiddenTests,
    datasetHead: detectGitHead(directory),
  };
}

async function readInstructions(directory: string): Promise<string> {
  const candidates = [
    path.join(directory, '.docs', 'instructions.md'),
    path.join(directory, '.docs', 'instructions.append.md'),
    path.join(directory, 'README.md'),
  ];
  const parts: string[] = [];
  for (const candidate of candidates) {
    if (await exists(candidate)) parts.push(await readText(candidate));
  }
  if (parts.length > 0) return parts.join('\n\n');
  return `Complete the ${path.basename(directory)} exercise.`;
}

function detectedLanguage(directory: string): string {
  const parts = path.normalize(directory).split(path.sep);
  const index = parts.lastIndexOf('exercises');
  if (index > 0) return parts[index - 1] ?? path.basename(path.dirname(directory));
  return path.basename(path.dirname(path.dirname(directory)));
}

function normalizeRelative(file: string): string {
  return file.replaceAll('\\', '/').replace(/^\.\//, '');
}

async function listFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(directory: string): Promise<void> {
    for (const entry of await safeReaddir(directory)) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '.git' || entry.name === '.meta' || entry.name === '.docs') continue;
        await walk(absolute);
      } else if (entry.isFile()) {
        out.push(path.relative(root, absolute));
      }
    }
  }
  await walk(root);
  return out.sort();
}

async function safeReaddir(directory: string): Promise<import('node:fs').Dirent[]> {
  try {
    return await fsp.readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const aiderSystemPrompt = benchmarkSystemPrompt('the Aider Polyglot benchmark');
