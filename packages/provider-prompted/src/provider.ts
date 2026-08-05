import type {
  CompletionChunk,
  CompletionRequest,
  Message,
  ModelProvider,
  ProviderCapabilities,
  ProviderId,
  ToolCall,
} from '@helion/agent-core';
import { ToolCallStreamParser } from '@helion/native';
import {
  type ParsedToolCall,
  formatToolDefinitions,
  hasIncompleteToolCall,
  parseToolCalls,
  stripToolCalls,
  validateToolCall,
} from './format.js';

export type PromptedProviderOptions = {
  inner: ModelProvider;
  maxReprompts?: number;
};

const DEFAULT_MAX_REPROMPTS = 2;

export class PromptedProvider implements ModelProvider {
  readonly id: ProviderId;
  readonly model: string;
  readonly capabilities: ProviderCapabilities;

  private readonly inner: ModelProvider;
  private readonly maxReprompts: number;

  constructor(options: PromptedProviderOptions) {
    this.inner = options.inner;
    this.maxReprompts = options.maxReprompts ?? DEFAULT_MAX_REPROMPTS;
    this.id = this.inner.id;
    this.model = this.inner.model;
    this.capabilities = { ...this.inner.capabilities, toolCalling: 'prompted' };
  }

  async *complete(req: CompletionRequest): AsyncIterable<CompletionChunk> {
    const prompt = buildPromptedRequest(req);
    const toolNames = new Set(req.tools.map((t) => t.name));

    let workingMessages = prompt.messages;
    let rePromptCount = 0;
    let yieldedAnyToolCall = false;

    while (true) {
      const innerReq: CompletionRequest = {
        ...req,
        messages: workingMessages,
        tools: [],
      };

      const parser = new ToolCallStreamParser();
      let rawText = '';
      yield { type: 'message_start' };

      let _innerError: { type: 'error'; error: { message: string; code?: string } } | null = null;
      let innerUsage: { input_tokens: number; output_tokens: number } | undefined;
      let innerFinishReason: string | undefined;

      for await (const chunk of this.inner.complete(innerReq)) {
        if (chunk.type === 'text_delta') {
          rawText += chunk.text;
          parser.feed(chunk.text);
          const prose = parser.takeProse();
          if (prose) yield { type: 'text_delta', text: prose };
          continue;
        }
        if (chunk.type === 'message_end') {
          innerFinishReason = chunk.finish_reason;
          if (chunk.usage) innerUsage = chunk.usage;
        }
        if (chunk.type === 'error') {
          _innerError = chunk;
          yield chunk;
          return;
        }
      }

      if (innerUsage) {
        void innerUsage;
      }

      const reparsed = parseToolCalls(rawText);
      const textWithoutToolCalls = stripToolCalls(rawText);

      if (reparsed.length > 0) {
        const validated: ToolCall[] = [];
        let firstError: { reason: string; call: ParsedToolCall } | null = null;
        for (const call of reparsed) {
          if (!toolNames.has(call.name)) {
            if (!firstError) firstError = { reason: `unknown tool: ${call.name}`, call };
            continue;
          }
          const err = validateToolCall(req.tools, call);
          if (err) {
            if (!firstError) firstError = { reason: err.reason, call };
            continue;
          }
          validated.push({ id: call.id, name: call.name, arguments: call.arguments });
        }

        if (validated.length > 0) {
          for (const call of validated) {
            yield { type: 'tool_call_start', id: call.id, name: call.name };
            yield {
              type: 'tool_call_end',
              id: call.id,
              name: call.name,
              arguments: call.arguments,
            };
          }
          yieldedAnyToolCall = true;
          yield { type: 'message_end', finish_reason: 'tool_use' };
          return;
        }

        if (firstError && rePromptCount < this.maxReprompts) {
          rePromptCount += 1;
          workingMessages = [
            ...workingMessages,
            { role: 'assistant', content: rawText },
            rePromptMessage(firstError.reason, firstError.call),
          ];
          continue;
        }

        yield { type: 'message_end', finish_reason: mapFinishReason(innerFinishReason) };
        return;
      }

      if (hasIncompleteToolCall(rawText) && rePromptCount < this.maxReprompts) {
        rePromptCount += 1;
        workingMessages = [
          ...workingMessages,
          { role: 'assistant', content: rawText },
          {
            role: 'user',
            content:
              'Your previous response was cut off mid-tool-call. Please complete the tool call block, or re-respond without a tool call.',
          },
        ];
        continue;
      }

      if (textWithoutToolCalls) {
        yield { type: 'message_end', finish_reason: mapFinishReason(innerFinishReason) };
        return;
      }

      yield { type: 'message_end', finish_reason: 'stop' };
      return;
    }

    void yieldedAnyToolCall;
  }

  async countTokens(text: string): Promise<number> {
    return this.inner.countTokens(text);
  }
}

function buildPromptedRequest(req: CompletionRequest): {
  system: string;
  messages: Message[];
  toolDefinitions: string;
} {
  const toolDefinitions = formatToolDefinitions(req.tools);
  const systemParts: string[] = [];
  const originalSystem = req.messages.find((m) => m.role === 'system');
  if (originalSystem) systemParts.push(originalSystem.content);
  if (toolDefinitions) systemParts.push(toolDefinitions);
  const system = systemParts.join('\n\n');
  const messages = req.messages.filter((m) => m.role !== 'system');
  return { system, messages, toolDefinitions };
}

function rePromptMessage(reason: string, call: ParsedToolCall): Message {
  return {
    role: 'user',
    content: `Your last tool call was invalid. Reason: ${reason}.\nThe attempted call was: ${call.rawJson}\nPlease re-emit a corrected tool call, or respond without a tool call.`,
  };
}

function mapFinishReason(reason: string | undefined): 'stop' | 'max_tokens' | 'error' {
  if (reason === 'max_tokens' || reason === 'length') return 'max_tokens';
  if (reason === 'error') return 'error';
  return 'stop';
}
