import type {
  Tool as AnthropicTool,
  ImageBlockParam,
  TextBlockParam,
  ToolResultBlockParam,
  ToolUseBlockParam,
} from '@anthropic-ai/sdk/resources/messages';
import type { CacheBreakpoint } from '@helion/agent-core';
import type { ContentBlock, Message, Tool, ToolCall } from '@helion/agent-core';

export type CacheControl = { type: 'ephemeral' };

export type CachedTextBlock = TextBlockParam & { cache_control?: CacheControl };
export type CachedImageBlock = ImageBlockParam & { cache_control?: CacheControl };
export type CachedToolUseBlock = ToolUseBlockParam & { cache_control?: CacheControl };
export type CachedToolResultBlock = ToolResultBlockParam & { cache_control?: CacheControl };
export type CachedTool = AnthropicTool & { cache_control?: CacheControl };

export type CachedMessageParam = {
  role: 'user' | 'assistant';
  content:
    | string
    | Array<CachedTextBlock | CachedImageBlock | CachedToolUseBlock | CachedToolResultBlock>;
};

export function toAnthropicMessages(
  messages: Message[],
  cache?: CacheBreakpoint[],
): { system?: string | CachedTextBlock[]; messages: CachedMessageParam[] } {
  const systemParts: string[] = [];
  const out: CachedMessageParam[] = [];
  const outputByInput = new Map<number, CachedMessageParam>();

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]!;
    if (msg.role === 'system') {
      // Anthropic accepts one system prompt, but the history can carry more
      // than one system message: the operator prompt and project rules, a
      // resume summary, a loop admonition, or a salvage note. Keep them all,
      // in order. Last-wins would silently discard the operator's rules.
      systemParts.push(msg.content);
      continue;
    }

    if (msg.role === 'user') {
      const param: CachedMessageParam = {
        role: 'user',
        content: normalizeUserContent(msg.content),
      };
      out.push(param);
      outputByInput.set(i, param);
      continue;
    }

    if (msg.role === 'assistant') {
      const blocks: Array<CachedTextBlock | CachedToolUseBlock> = [];
      if (msg.content) {
        blocks.push({ type: 'text', text: msg.content });
      }
      for (const tc of msg.tool_calls ?? []) {
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.arguments as Record<string, unknown>,
        });
      }
      const param: CachedMessageParam = { role: 'assistant', content: blocks };
      out.push(param);
      outputByInput.set(i, param);
      continue;
    }

    if (msg.role === 'tool') {
      const prev = out[out.length - 1];
      if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
        const blocks = prev.content as Array<
          CachedTextBlock | CachedImageBlock | CachedToolResultBlock
        >;
        const lastIsToolResult = blocks[blocks.length - 1]?.type === 'tool_result';
        if (lastIsToolResult) {
          blocks.push({
            type: 'tool_result',
            tool_use_id: msg.tool_call_id,
            content: msg.content,
          });
          outputByInput.set(i, prev);
          continue;
        }
      }
      const param: CachedMessageParam = {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: msg.tool_call_id,
            content: msg.content,
          },
        ],
      };
      out.push(param);
      outputByInput.set(i, param);
    }
  }

  const system = systemParts.length > 0 ? systemParts.join('\n\n') : undefined;
  const result: { system?: string | CachedTextBlock[]; messages: CachedMessageParam[] } = {
    messages: out,
  };

  const systemBreakpoint = cache?.find((b) => b.kind === 'system');
  if (systemBreakpoint && system !== undefined) {
    result.system = [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }];
  } else if (system !== undefined) {
    result.system = system;
  }

  for (const b of cache ?? []) {
    if (b.kind !== 'message') continue;
    const param = outputByInput.get(b.index);
    if (!param) continue;
    if (typeof param.content === 'string') {
      param.content = [{ type: 'text', text: param.content, cache_control: { type: 'ephemeral' } }];
      continue;
    }
    if (param.content.length > 0) {
      const last = param.content[param.content.length - 1]!;
      const lastWithCache = last as CachedTextBlock & { cache_control?: CacheControl };
      lastWithCache.cache_control = { type: 'ephemeral' };
    }
  }

  return result;
}

function normalizeUserContent(
  content: string | ContentBlock[],
): string | Array<CachedTextBlock | CachedImageBlock> {
  if (typeof content === 'string') return content;
  const out: Array<CachedTextBlock | CachedImageBlock> = [];
  for (const b of content) {
    if (b.type === 'text') {
      out.push({ type: 'text', text: b.text });
      continue;
    }
    if (b.source.kind === 'base64') {
      const mediaType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' = isImageMediaType(
        b.source.mime_type,
      )
        ? b.source.mime_type
        : 'image/png';
      out.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: mediaType,
          data: b.source.data,
        },
      });
      continue;
    }
    throw new Error(
      'Anthropic provider only accepts base64-encoded images. ' +
        'URL sources must be fetched and base64-encoded by the caller.',
    );
  }
  return out;
}

function isImageMediaType(
  mt: string,
): mt is 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' {
  return mt === 'image/jpeg' || mt === 'image/png' || mt === 'image/gif' || mt === 'image/webp';
}

export function toAnthropicTools(tools: Tool[], cache?: CacheBreakpoint[]): CachedTool[] {
  const breakpoints = new Set(
    cache
      ?.filter((b): b is Extract<CacheBreakpoint, { kind: 'tool' }> => b.kind === 'tool')
      .map((b) => b.index) ?? [],
  );
  return tools.map((t, i) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters as AnthropicTool.InputSchema,
    ...(breakpoints.has(i) ? { cache_control: { type: 'ephemeral' } as const } : {}),
  }));
}

export function fromAnthropicToolUseBlock(block: {
  id: string;
  name: string;
  input: unknown;
}): ToolCall {
  return {
    id: block.id,
    name: block.name,
    arguments: block.input,
  };
}

export function fromAnthropicFinishReason(stopReason: string | null): string {
  if (stopReason === 'end_turn') return 'stop';
  if (stopReason === 'tool_use') return 'tool_use';
  if (stopReason === 'max_tokens') return 'max_tokens';
  if (stopReason === 'stop_sequence') return 'stop';
  return stopReason ?? 'stop';
}
