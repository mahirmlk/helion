import type { DisplayMessage } from '../state/store.js';

/**
 * Render the transcript as a portable markdown document. Tool calls collapse
 * to one status line each; tool output is included up to a cap so the export
 * stays readable but not lossy to the point of uselessness.
 */

const MAX_TOOL_OUTPUT_CHARS = 4_000;

/** What `/copy [target]` extracts from the transcript. */
export type CopyTarget = 'last' | 'tool' | 'user' | 'all';

/** Parse the `/copy` argument; unknown words fall back to `last`. */
export function parseCopyTarget(arg: string): CopyTarget {
  switch (arg.trim().toLowerCase()) {
    case 'tool':
    case 'output':
      return 'tool';
    case 'user':
    case 'prompt':
      return 'user';
    case 'all':
    case 'transcript':
      return 'all';
    default:
      return 'last';
  }
}

function lastOf<T extends DisplayMessage>(
  messages: readonly DisplayMessage[],
  kind: T['kind'],
): T | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.kind === kind) return m as T;
  }
  return null;
}

/** The text `/copy <target>` places on the clipboard, or null when there is
 *  nothing to copy for that target. */
export function extractCopyText(
  messages: readonly DisplayMessage[],
  target: CopyTarget,
  opts: { sessionId: string; model: string },
): string | null {
  if (target === 'all') return renderTranscript(messages, opts);
  if (target === 'tool') {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]!;
      if (m.kind === 'tool-call' && (m.output ?? '').trim().length > 0) {
        return m.output ?? null;
      }
    }
    return null;
  }
  if (target === 'user') {
    const m = lastOf(messages, 'user');
    return m?.kind === 'user' ? m.text : null;
  }
  const m = lastOf(messages, 'assistant-complete') ?? lastOf(messages, 'assistant-streaming');
  if (m && (m.kind === 'assistant-complete' || m.kind === 'assistant-streaming')) return m.text;
  return null;
}

function fence(body: string): string {
  // Pick a fence the body cannot collide with.
  let ticks = '```';
  while (body.includes(ticks)) ticks += '`';
  return `${ticks}\n${body}\n${ticks}`;
}

function toolStatusMark(status: 'running' | 'done' | 'error'): string {
  if (status === 'running') return '…';
  return status === 'error' ? '✗' : '✓';
}

export function renderTranscript(
  messages: readonly DisplayMessage[],
  opts: { sessionId: string; model: string },
): string {
  const lines: string[] = [
    '# Helion transcript',
    '',
    `- session: \`${opts.sessionId}\``,
    `- model: \`${opts.model}\``,
    `- exported: ${new Date().toISOString()}`,
    `- messages: ${messages.length}`,
    '',
    '---',
    '',
  ];
  for (const m of messages) {
    switch (m.kind) {
      case 'user':
        lines.push('## you', '', m.text, '');
        break;
      case 'assistant-streaming':
      case 'assistant-complete':
        lines.push('## helion', '', m.text || '*(no content)*', '');
        break;
      case 'tool-call': {
        const head = `\`${toolStatusMark(m.status)} ${m.name}\`${m.durationMs ? ` — ${m.durationMs}ms` : ''}`;
        const output = (m.output ?? '').slice(0, MAX_TOOL_OUTPUT_CHARS);
        lines.push(head, output.length > 0 ? fence(output) : '', '');
        break;
      }
      case 'error':
        lines.push(`> ⚠ error: ${m.message}`, '');
        break;
      case 'info':
        lines.push(`> ${m.text}`, '');
        break;
      case 'compaction':
        lines.push(`> ⤓ compacted ${m.beforeTokens} → ${m.afterTokens} tokens`, '');
        break;
      case 'plan': {
        lines.push('## plan');
        for (const s of m.steps) {
          lines.push(`- [${s.status === 'done' ? 'x' : ' '}] ${s.tool} — ${s.rationale}`);
        }
        lines.push('', m.text, '');
        break;
      }
      case 'thinking':
        lines.push(`> 💭 ${m.text}`, '');
        break;
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
}
