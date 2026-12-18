import type { AgentEvent } from '@helion/agent-core';
import { describeVerification } from '@helion/agent-core';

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
    case 'tool_call_delta':
      // The arguments are still streaming in; the call is formatted when it
      // is complete.
      return '';
    case 'edit_ghost':
      return ev.ready && ev.preview ? `◇ ghost: ${ev.name} — ${ev.preview.slice(0, 80)}…` : '';
    case 'plan_proposed':
      return `▤ plan: ${ev.steps.length} step(s)`;
    case 'plan_step_status':
      return `▤ plan step ${ev.stepIndex}: ${ev.status}`;
    case 'verification':
      return `◇ ${describeVerification(ev.result)}`;
    case 'tool_result':
      return `${ev.is_error ? '✗' : '✓'} ${ev.name} ${ev.output.slice(0, 120)}${ev.output.length > 120 ? '…' : ''}`;
    case 'permission_required':
      return `? permission: ${ev.request.kind}`;
    case 'permission_resolved':
      return `  permission ${ev.decision}`;
    case 'permission_decision':
      return `  permission ${ev.decision} (${ev.source.label})`;
    case 'run_metrics':
      return `⏱ run ${ev.metrics.duration_ms}ms · model ${ev.metrics.model.duration_ms}ms · tools ${ev.metrics.tools.duration_ms}ms`;
    case 'usage':
      return `$ tokens (${ev.token_source}) in=${ev.input_tokens} cache-read=${ev.cache_read_input_tokens ?? 0} cache-write=${ev.cache_creation_input_tokens ?? 0} out=${ev.output_tokens} cost=${ev.cost_source === 'catalog_estimate' ? `~$${ev.cost_usd.toFixed(4)}` : 'unavailable'}`;
    case 'compaction':
      return `⇄ compacted ${ev.before_tokens} → ${ev.after_tokens}`;
    case 'message_end':
      return `── end (${ev.finish_reason})`;
    case 'error':
      return `! error: ${ev.error.message}`;
    case 'session_end':
      return `■ session ended (${ev.reason})`;
    default: {
      // Every event variant is formatted above. A new one has to be
      // formatted deliberately rather than dumped as raw JSON, so this line
      // must fail to compile when a variant is added.
      const _exhaustive: never = ev;
      return _exhaustive;
    }
  }
}
