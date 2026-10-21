import type { AgentEvent } from '@helion/agent-core';
import type { Message, ToolCall } from '@helion/agent-core';

/**
 * Turns a stream of agent events into the messages a provider expects.
 *
 * A transport that keeps the conversation in memory — the headless
 * transport, or a one-shot run — has to send the previous assistant and
 * tool messages back to the model, or every turn would start from nothing.
 *
 * The message order matches what the agent produces: the assistant message
 * (carrying its tool calls) first, then the tool results that answer them.
 */
export class HistoryBuilder {
  private readonly messages: Message[] = [];
  private text = '';
  private toolCalls: ToolCall[] = [];
  /** The tool calls that have been answered by a result. */
  private readonly answered = new Set<string>();

  /** The messages produced since the last `drain()`. */
  drain(): Message[] {
    const out = this.messages.splice(0, this.messages.length);
    this.text = '';
    this.toolCalls = [];
    // The filter reads the answers, so they are cleared afterwards.
    const complete = out.filter((m) => isComplete(m, this.answered));
    this.answered.clear();
    return complete;
  }

  push(ev: AgentEvent): void {
    switch (ev.type) {
      case 'text_delta':
        this.text += ev.delta;
        return;
      case 'tool_call_end':
        this.toolCalls.push({ id: ev.id, name: ev.name, arguments: ev.arguments });
        return;
      case 'tool_result':
        this.answered.add(ev.id);
        // The tool result answers the assistant message that carried the
        // call, so it goes in right after that message — which the agent
        // emitted before running the tool.
        this.messages.push({
          role: 'tool',
          tool_call_id: ev.id,
          name: ev.name,
          content: ev.output,
        });
        return;
      case 'message_end': {
        const content = this.text;
        const toolCalls = this.toolCalls;
        this.text = '';
        this.toolCalls = [];
        this.messages.push({
          role: 'assistant',
          content,
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
          finish_reason: ev.finish_reason,
        });
        return;
      }
      default:
        return;
    }
  }
}

/**
 * Whether a message can be sent to a provider as it stands.
 *
 * A tool call with no result is not a valid transcript: an
 * Anthropic-class API rejects a `tool_use` block that no `tool_result`
 * answers, and an assistant message with neither text nor calls is
 * rejected too. The plan path produces both — it ends the turn with a
 * proposed plan and no results — so they are dropped rather than
 * persisted.
 */
function isComplete(message: Message, answered: ReadonlySet<string>): boolean {
  if (message.role !== 'assistant') return true;
  const calls = message.tool_calls ?? [];
  if (calls.length === 0) {
    // Nothing to answer: an empty assistant message is not a valid turn.
    return message.content.length > 0;
  }
  // The calls that were never answered are dropped. A call whose result
  // arrived keeps its place.
  const kept = calls.filter((c) => answered.has(c.id));
  if (kept.length === calls.length) return true;
  if (kept.length === 0 && message.content.length === 0) return false;
  message.tool_calls = kept;
  return true;
}
