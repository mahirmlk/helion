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

  /** The messages produced since the last `drain()`. */
  drain(): Message[] {
    const out = this.messages.splice(0, this.messages.length);
    this.text = '';
    this.toolCalls = [];
    return out;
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
