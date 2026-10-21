import { type SessionMetadata, SessionStore } from '@helion/sessions';
import { formatRelativeTime } from '../lib/format.js';
import { projectSessionsDir } from '../lib/paths.js';

export type SessionsListOptions = {
  cwd: string;
  dataDir?: string;
  limit?: number;
  json?: boolean;
};

export async function listSessions(opts: SessionsListOptions): Promise<SessionMetadata[]> {
  const store = new SessionStore(projectSessionsDir(opts.cwd, opts.dataDir));
  try {
    await store.init();
    const all = await store.list();
    return opts.limit ? all.slice(0, opts.limit) : all;
  } finally {
    await store.close();
  }
}

export function formatSessionsList(sessions: SessionMetadata[]): string {
  if (sessions.length === 0) return '(no sessions)';
  const lines: string[] = [
    'ID                              TITLE                  UPDATED     MODEL',
  ];
  for (const s of sessions) {
    const id = s.id.padEnd(32);
    const title = (s.title || 'Untitled').slice(0, 22).padEnd(22);
    const updated = formatRelativeTime(s.updatedAt).padEnd(11);
    const model = s.model ?? 'unknown';
    lines.push(`${id} ${title} ${updated} ${model}`);
  }
  return lines.join('\n');
}

export function formatSessionsJson(sessions: SessionMetadata[]): string {
  // Compact: the output is read by a machine, and a consumer that reads it
  // line by line pays for every line.
  return JSON.stringify(sessions);
}

export async function showSession(id: string, cwd: string, dataDir?: string): Promise<string> {
  const store = new SessionStore(projectSessionsDir(cwd, dataDir));
  try {
    const rec = await store.load(id);
    if (!rec) {
      throw new Error(`session not found: ${id}`);
    }
    const lines: string[] = [];
    lines.push(`Session: ${rec.metadata.id}`);
    lines.push(`Title:   ${rec.metadata.title}`);
    lines.push(`Cwd:     ${rec.metadata.cwd}`);
    lines.push(`Model:   ${rec.metadata.model}`);
    lines.push(`Created: ${new Date(rec.metadata.createdAt).toISOString()}`);
    lines.push(`Updated: ${new Date(rec.metadata.updatedAt).toISOString()}`);
    lines.push(`Messages: ${rec.messages.length}`);
    if (rec.metadata.summary) {
      lines.push(`Summary: ${rec.metadata.summary.slice(0, 200)}`);
    }
    lines.push('');
    lines.push('---');
    for (const m of rec.messages) {
      if (m.role === 'system') continue;
      if (m.role === 'user') {
        lines.push(
          `[user]\n${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}\n`,
        );
      } else if (m.role === 'assistant') {
        lines.push(`[assistant]\n${m.content || ''}`);
        if (m.tool_calls && m.tool_calls.length > 0) {
          lines.push(`(tool calls: ${m.tool_calls.map((t) => t.name).join(', ')})`);
        }
        lines.push('');
      } else if (m.role === 'tool') {
        lines.push(
          `[tool:${m.name}] ${m.content.slice(0, 200)}${m.content.length > 200 ? '…' : ''}`,
        );
      }
    }
    return lines.join('\n');
  } finally {
    await store.close();
  }
}

export async function deleteSession(id: string, cwd: string, dataDir?: string): Promise<boolean> {
  const store = new SessionStore(projectSessionsDir(cwd, dataDir));
  try {
    return await store.delete(id);
  } finally {
    await store.close();
  }
}

/**
 * A session's record, as JSON.
 *
 * The store is the single place that knows what a session is, so anything
 * that has to read one — the Desktop, for instance — asks for it here
 * rather than reading the store's files itself.
 *
 * The record is the transcript: the metadata and the messages. The file
 * journal is *not* included: it holds the full contents of every file the
 * session edited, once per snapshot, so a session that edited a large
 * file carries megabytes of it — and a reader of the transcript does not
 * want it. The consumers that do want the journal (sharing, undo) read
 * the store directly.
 *
 * Returns `null` when the session does not exist.
 */
export async function sessionRecordJson(
  id: string,
  cwd: string,
  dataDir?: string,
): Promise<string | null> {
  const store = new SessionStore(projectSessionsDir(cwd, dataDir));
  try {
    const rec = await store.load(id);
    if (!rec) return null;
    // Compact, for the same reason as the session list.
    return JSON.stringify({ metadata: rec.metadata, messages: rec.messages });
  } finally {
    await store.close();
  }
}
