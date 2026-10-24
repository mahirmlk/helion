import type { DisplayMessage } from '../state/store.js';

/**
 * Render the transcript as a portable markdown document. Tool calls collapse
 * to one status line each; tool output is included up to a cap so the export
 * stays readable but not lossy to the point of uselessness.
 */

const MAX_TOOL_OUTPUT_CHARS = 4_000;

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
