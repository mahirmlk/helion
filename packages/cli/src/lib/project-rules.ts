import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { AgentRules } from '@helion/agent-core';

/**
 * Where project rules come from, and how much of them is kept.
 */

/** The maximum number of characters of rule text that is injected. */
export const MAX_RULES_CHARS = 16_000;

/**
 * The rule files Helion reads, in precedence order.
 *
 * `.helion/rules.md` is usually local state, but its ignored status does not
 * prove who wrote it or whether its content changed after review. Both sources
 * remain untrusted until a future digest-bound operator trust flow exists.
 *
 * `AGENTS.md` is **repository content**: it arrives with a clone and can be
 * written by anyone. It is untrusted — it may describe conventions, but it
 * cannot change the operator's instructions.
 */
export const RULE_SOURCES: ReadonlyArray<{ path: string }> = [
  { path: path.join('.helion', 'rules.md') },
  { path: 'AGENTS.md' },
];

export type LoadedProjectRules = {
  /** The file the rules came from, relative to the project root. */
  source: string;
  /** The (possibly truncated) rule text. */
  content: string;
  /** True for the operator's own local rules; false for repository content. */
  trusted: boolean;
  /** SHA-256 of the exact source bytes read. */
  digest: string;
  /** True when the text was cut short. */
  truncated: boolean;
};

/**
 * Load the project's rules, with their origin and trust level.
 *
 * The first file that exists wins, so the operator's local rules take
 * precedence over the repository's.
 */
export async function loadProjectRuleSource(cwd: string): Promise<LoadedProjectRules | null> {
  const root = path.resolve(cwd);
  for (const candidate of RULE_SOURCES) {
    const abs = path.join(root, candidate.path);
    let raw: string;
    try {
      raw = await fsp.readFile(abs, 'utf8');
    } catch (error) {
      if (isMissingFile(error)) continue;
      throw error;
    }
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;
    const truncated = trimmed.length > MAX_RULES_CHARS;
    const content = truncated
      ? `${trimmed.slice(0, MAX_RULES_CHARS)}\n\n[truncated: ${trimmed.length - MAX_RULES_CHARS} more characters]`
      : trimmed;
    return {
      source: candidate.path.split(path.sep).join('/'),
      content,
      trusted: false,
      digest: createHash('sha256').update(raw, 'utf8').digest('hex'),
      truncated,
    };
  }
  return null;
}

/**
 * Load the project rules in the shape the agent expects.
 */
export async function loadProjectRules(cwd: string): Promise<AgentRules | undefined> {
  const loaded = await loadProjectRuleSource(cwd);
  if (!loaded) return undefined;
  return {
    content: loaded.content,
    source: loaded.source,
    trusted: loaded.trusted,
    digest: loaded.digest,
  };
}

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
