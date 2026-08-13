import type { AgentEvent } from '@helion/agent-core';

export function formatEvent(ev: AgentEvent): string {
  switch (ev.type) {
    case 'session_start':
      return `▶ session ${ev.session_id} (${ev.model})`;
    case 'status':
      return ev.status === 'thinking' ? '··· thinking' : `··· ${ev.status} ${ev.tool ?? ''}`.trim();
    case 'message_start':
      return `── ${ev.role} message`;
    case 'text_delta':
      return ev.delta;
    case 'thinking_delta':
      return `… ${ev.delta}`;
    case 'thinking_end':
      return '';
    case 'tool_call_start':
      return `⚙ ${ev.name}(${ev.id})`;
    case 'tool_call_end':
      return `⚙ ${ev.name} args=${JSON.stringify(ev.arguments)}`;
    case 'tool_result':
      return `${ev.is_error ? '✗' : '✓'} ${ev.name} ${ev.output.slice(0, 120)}${ev.output.length > 120 ? '…' : ''}`;
    case 'permission_required':
      return `? permission: ${ev.request.kind}`;
    case 'permission_resolved':
      return `  permission ${ev.decision}`;
    case 'usage':
      return `$ tokens in=${ev.input_tokens} out=${ev.output_tokens} cost=$${ev.cost_usd.toFixed(4)}`;
    case 'compaction':
      return `⇄ compacted ${ev.before_tokens} → ${ev.after_tokens}`;
    case 'message_end':
      return `── end (${ev.finish_reason})`;
    case 'error':
      return `! error: ${ev.error.message}`;
    case 'session_end':
      return `■ session ended (${ev.reason})`;
    default:
      return JSON.stringify(ev);
  }
}
