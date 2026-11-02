import { promises as fsp } from 'node:fs';
import { resolveReal } from '@helion/fs';

/**
 * `@path` mentions typed into the input line. The autocomplete offers agents
 * and files under the same `@` trigger; only file mentions carry content.
 * A mention is a `@` followed by a non-space token, optionally wrapped in
 * double quotes when the path contains spaces.
 */

// The `@` must start a word (input start or whitespace before it), so an
// email address like bob@example.com never becomes a file mention.
const MENTION_RE = /(?:^|(?<=\s))@("(?:[^"\\]|\\.)*"|(?:\\ |\S)+)/g;

/** Cap per-mention content so one huge file cannot flood the prompt. */
const MAX_MENTION_CHARS = 64_000;

export type Mention = {
  /** The token as typed, without the leading `@` (quotes kept). */
  raw: string;
  /** The path as resolved for lookup (quotes and escapes removed). */
  target: string;
  kind: 'file' | 'missing' | 'agent';
};

function unquote(token: string): string {
  if (token.startsWith('"') && token.endsWith('"') && token.length >= 2) {
    return token.slice(1, -1).replaceAll('\\"', '"').replaceAll('\\\\', '\\');
  }
  // Trailing sentence punctuation is prose, not the filename: "see @README.md."
  // targets README.md. Quotes and closing brackets can legitimately end a
  // name, so they are kept.
  return unescapeSpaces(token).replace(/[.,;:!?]+$/, '');
}

/** Mentions in `text`: `@file.ts`, `@"my notes.md"`, `@src\util` — plus the
 *  subagent names passed in `agents`, which are recognized as agent mentions
 *  and never read from disk. */
export function findMentions(text: string, agents: readonly string[] = []): Mention[] {
  const knownAgents = new Set(agents);
  const out: Mention[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(MENTION_RE)) {
    const raw = match[1];
    if (!raw) continue;
    const target = unquote(raw);
    if (target.length === 0 || seen.has(target)) continue;
    seen.add(target);
    if (knownAgents.has(target)) {
      out.push({ raw, target, kind: 'agent' });
      continue;
    }
    out.push({ raw, target, kind: 'file' });
  }
  return out;
}

function unescapeSpaces(token: string): string {
  return token.replaceAll('\\ ', ' ');
}

export type MentionBlock = {
  mention: Mention;
  /** `<context_file>` block content, present for readable files. */
  block?: string;
};

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

/** Read every file mention under `cwd` and render it as a context block.
 *  Missing or unreadable files produce a marker block the model can see.
 *  Paths that escape the workspace are treated as missing, never read. */
export async function resolveMentions(
  text: string,
  cwd: string,
  agents: readonly string[] = [],
): Promise<MentionBlock[]> {
  const blocks: MentionBlock[] = [];
  for (const mention of findMentions(text, agents)) {
    if (mention.kind === 'agent') {
      blocks.push({ mention });
      continue;
    }
    let abs: string;
    try {
      abs = await resolveReal(mention.target, cwd);
    } catch {
      blocks.push({
        mention,
        block: `<context_file path="${escapeAttribute(mention.target)}" error="outside the workspace"/>`,
      });
      continue;
    }
    const safeTarget = escapeAttribute(mention.target);
    try {
      const stat = await fsp.stat(abs);
      if (stat.isDirectory()) {
        blocks.push({
          mention,
          block: `<context_file path="${safeTarget}" error="is a directory"/>`,
        });
        continue;
      }
      let content = await fsp.readFile(abs, 'utf8');
      if (content.length > MAX_MENTION_CHARS) {
        content = `${content.slice(0, MAX_MENTION_CHARS)}\n… (truncated at ${MAX_MENTION_CHARS} characters)`;
      }
      blocks.push({
        mention,
        block: `<context_file path="${safeTarget}">\n${content}\n</context_file>`,
      });
    } catch {
      blocks.push({ mention, block: `<context_file path="${safeTarget}" error="not found"/>` });
    }
  }
  return blocks;
}

/** The `@`-mention summary line shown to the user, e.g. `2 files attached · 1 missing`. */
export function mentionSummary(blocks: readonly MentionBlock[]): string {
  const files = blocks.filter((b) => b.mention.kind === 'file');
  const ok = files.filter((b) => b.block !== undefined && !b.block.includes('error='));
  const missing = files.length - ok.length;
  const parts: string[] = [];
  if (ok.length > 0) parts.push(`${ok.length} file${ok.length === 1 ? '' : 's'} attached`);
  if (missing > 0) parts.push(`${missing} missing`);
  return parts.join(' · ');
}
