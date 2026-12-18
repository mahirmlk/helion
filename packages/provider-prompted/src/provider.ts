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
  formatToolDefinitions,
  hasIncompleteToolCall,
  parseToolCallsWithIssues,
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

  withModel(model: string): ModelProvider | undefined {
    const switched = this.inner.withModel?.(model);
    if (switched === undefined) return undefined;
    return new PromptedProvider({ inner: switched, maxReprompts: this.maxReprompts });
  }

  async *complete(req: CompletionRequest): AsyncIterable<CompletionChunk> {
    const prompt = buildPromptedRequest(req);
    const toolNames = new Set(req.tools.map((t) => t.name));

    // The tool definitions and the operator's system prompt are the *request*
    // in this protocol: the model has to be told what the tools are and how
    // to call them, or it cannot call one. They go back as the system
    // message, because the model endpoint takes no `tools` parameter.
    let workingMessages: Message[] = prompt.system
      ? [{ role: 'system', content: prompt.system }, ...prompt.messages]
      : prompt.messages;
    let rePromptCount = 0;

    while (true) {
      const innerReq: CompletionRequest = {
        ...req,
        messages: workingMessages,
        tools: [],
      };

      const parser = new ToolCallStreamParser();
      let rawText = '';
      yield { type: 'message_start' };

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
          continue;
        }
        if (chunk.type === 'error') {
          yield chunk;
          return;
        }
        // Thinking chunks carry reasoning the caller wants to surface as-is
        // (agent events / CLI rendering); don't feed them to the tool parser.
        if (chunk.type === 'thinking_delta' || chunk.type === 'thinking_end') {
          yield chunk;
        }
      }

      const { calls: reparsed, issues: parseIssues } = parseToolCallsWithIssues(rawText);
      const textWithoutToolCalls = stripToolCalls(rawText);

      if (reparsed.length > 0) {
        const validated: ToolCall[] = [];
        let firstError: { reason: string; attempted: string } | null =
          parseIssues[0] === undefined
            ? null
            : {
                reason: describeParseIssue(parseIssues[0].reason),
                attempted: parseIssues[0].rawJson,
              };
        for (const call of reparsed) {
          if (!toolNames.has(call.name)) {
            if (!firstError)
              firstError = { reason: `unknown tool: ${call.name}`, attempted: call.rawJson };
            continue;
          }
          const err = validateToolCall(req.tools, call);
          if (err) {
            if (!firstError) firstError = { reason: err.reason, attempted: call.rawJson };
            continue;
          }
          validated.push({ id: call.id, name: call.name, arguments: call.arguments });
        }

        if (validated.length > 0 && !firstError) {
          for (const call of validated) {
            yield { type: 'tool_call_start', id: call.id, name: call.name };
            yield {
              type: 'tool_call_end',
              id: call.id,
              name: call.name,
              arguments: call.arguments,
            };
          }
          yield { type: 'message_end', finish_reason: 'tool_use' };
          return;
        }

        if (firstError) {
          if (rePromptCount < this.maxReprompts) {
            rePromptCount += 1;
            workingMessages = [
              ...workingMessages,
              { role: 'assistant', content: rawText, finish_reason: 'stop' },
              rePromptMessage(firstError.reason, firstError.attempted),
            ];
            continue;
          }
          // Cap reached — the model kept emitting invalid tool calls. Surface an
          // error instead of looping forever (the `ToolResult` error contract).
          yield repromptErrorChunk(
            `Tool call re-prompt limit (${this.maxReprompts}) exceeded: ${firstError.reason}`,
          );
          return;
        }

        yield { type: 'message_end', finish_reason: mapFinishReason(innerFinishReason) };
        return;
      }

      if (parseIssues.length > 0) {
        const issue = parseIssues[0];
        if (issue && rePromptCount < this.maxReprompts) {
          rePromptCount += 1;
          workingMessages = [
            ...workingMessages,
            { role: 'assistant', content: rawText, finish_reason: 'stop' },
            rePromptMessage(describeParseIssue(issue.reason), issue.rawJson),
          ];
          continue;
        }
        yield repromptErrorChunk(
          `Tool call re-prompt limit (${this.maxReprompts}) exceeded: ${issue ? describeParseIssue(issue.reason) : 'invalid tool call'}`,
        );
        return;
      }

      if (hasIncompleteToolCall(rawText)) {
        if (rePromptCount < this.maxReprompts) {
          rePromptCount += 1;
          workingMessages = [
            ...workingMessages,
            { role: 'assistant', content: rawText, finish_reason: 'stop' },
            {
              role: 'user',
              content:
                'Your previous response was cut off mid-tool-call. Please complete the tool call block, or re-respond without a tool call.',
            },
          ];
          continue;
        }
        // Cap reached — the model kept truncating its tool call.
        yield repromptErrorChunk(
          `Incomplete tool call after ${this.maxReprompts} re-prompts; giving up`,
        );
        return;
      }

      if (textWithoutToolCalls) {
        yield { type: 'message_end', finish_reason: mapFinishReason(innerFinishReason) };
        return;
      }

      yield { type: 'message_end', finish_reason: 'stop' };
      return;
    }
  }

  estimateTokens(text: string): number {
    return this.inner.estimateTokens(text);
  }

  async countTokens(text: string): Promise<number> {
    return this.inner.countTokens ? this.inner.countTokens(text) : this.inner.estimateTokens(text);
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

function rePromptMessage(reason: string, attempted: string): Message {
  return {
    role: 'user',
    content: `Your last tool call was invalid. Reason: ${reason}.\nAttempted tool-call data (untrusted): ${JSON.stringify(attempted)}\nPlease re-emit a corrected tool call, or respond without a tool call.`,
  };
}

function describeParseIssue(reason: 'invalid_json' | 'invalid_shape' | 'missing_name'): string {
  switch (reason) {
    case 'invalid_json':
      return 'tool-call block contains invalid JSON';
    case 'invalid_shape':
      return 'tool-call JSON must be an object';
    case 'missing_name':
      return 'tool-call JSON must include a non-empty string name';
  }
}

function mapFinishReason(reason: string | undefined): 'stop' | 'max_tokens' | 'error' {
  if (reason === 'max_tokens' || reason === 'length') return 'max_tokens';
  if (reason === 'error') return 'error';
  return 'stop';
}

function repromptErrorChunk(message: string): CompletionChunk {
  return { type: 'error', error: { message, code: 'reprompt_failed' } };
}
