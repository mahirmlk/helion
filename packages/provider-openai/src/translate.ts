import type { Message, Tool, ToolCall } from '@helion/agent-core';
import type {
  ChatCompletionMessageParam,
  ChatCompletionMessageToolCall,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';

export function toOpenAIMessages(messages: Message[]): ChatCompletionMessageParam[] {
  const out: ChatCompletionMessageParam[] = [];
  for (const msg of messages) {
    if (msg.role === 'system') {
      out.push({ role: 'system', content: msg.content });
      continue;
    }
    if (msg.role === 'user') {
      if (typeof msg.content === 'string') {
        out.push({ role: 'user', content: msg.content });
      } else {
        const blocks: Array<
          { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
        > = [];
        for (const b of msg.content) {
          if (b.type === 'text') {
            blocks.push({ type: 'text', text: b.text });
          } else if (b.type === 'image') {
            const url =
              b.source.kind === 'base64'
                ? `data:${b.source.mime_type};base64,${b.source.data}`
                : b.source.data;
            blocks.push({ type: 'image_url', image_url: { url } });
          }
        }
        out.push({ role: 'user', content: blocks });
      }
      continue;
    }
    if (msg.role === 'assistant') {
      const m: ChatCompletionMessageParam = { role: 'assistant', content: msg.content };
      if (msg.tool_calls && msg.tool_calls.length > 0) {
        const toolCalls: ChatCompletionMessageToolCall[] = msg.tool_calls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments ?? {}),
          },
        }));
        m.tool_calls = toolCalls;
      }
      out.push(m);
      continue;
    }
    if (msg.role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: msg.tool_call_id,
        content: msg.content,
      });
    }
  }
  return out;
}

export function toOpenAITools(tools: Tool[]): ChatCompletionTool[] {
  return tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters as Record<string, unknown>,
    },
  }));
}

export function fromOpenAIToolCalls(calls: ChatCompletionMessageToolCall[]): ToolCall[] {
  return calls.map((c) => {
    let parsed: unknown = {};
    try {
      parsed = JSON.parse(c.function.arguments);
    } catch {
      parsed = { _raw: c.function.arguments };
    }
    return { id: c.id, name: c.function.name, arguments: parsed };
  });
}

export function fromOpenAIFinishReason(reason: string): string {
  if (reason === 'stop') return 'stop';
  if (reason === 'tool_calls' || reason === 'function_call') return 'tool_use';
  if (reason === 'length') return 'max_tokens';
  if (reason === 'content_filter') return 'error';
  return reason;
}
