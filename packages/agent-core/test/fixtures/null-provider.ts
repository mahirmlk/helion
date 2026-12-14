import type { CompletionChunk, CompletionRequest, ModelProvider } from '../../src/provider.js';
import type { Message } from '../../src/types.js';

export type ScriptedResponse = {
  textDeltas?: string[];
  toolCalls?: Array<{ id: string; name: string; arguments: unknown }>;
  finishReason?: string;
  usage?: { input_tokens?: number; output_tokens?: number };
};

export class NullProvider implements ModelProvider {
  readonly id = 'custom' as const;
  readonly model: string;
  readonly capabilities = {
    toolCalling: 'native' as const,
    streaming: 'sse' as const,
    maxContextTokens: 200_000,
    supportsImages: true,
    supportsPromptCache: false,
  };

  private readonly scripts: ScriptedResponse[];
  public callCount = 0;
  public lastRequest: CompletionRequest | null = null;
  public lastSwitched: NullProvider | null = null;

  withModel(model: string): NullProvider {
    const next = new NullProvider({ model, scripts: this.scripts });
    this.lastSwitched = next;
    return next;
  }

  constructor(options: { model?: string; scripts: ScriptedResponse[] }) {
    this.model = options.model ?? 'null/test-model';
    this.scripts = options.scripts;
  }

  async *complete(req: CompletionRequest): AsyncIterable<CompletionChunk> {
    this.lastRequest = req;
    this.callCount += 1;
    const script = this.scripts[this.callCount - 1];
    if (!script) {
      yield {
        type: 'message_end',
        finish_reason: 'stop',
      };
      return;
    }

    yield { type: 'message_start' };

    for (const delta of script.textDeltas ?? []) {
      yield { type: 'text_delta', text: delta };
    }

    for (const tc of script.toolCalls ?? []) {
      yield { type: 'tool_call_start', id: tc.id, name: tc.name };
      yield { type: 'tool_call_delta', id: tc.id, arguments_delta: '' };
      yield {
        type: 'tool_call_end',
        id: tc.id,
        name: tc.name,
        arguments: tc.arguments,
      };
    }

    yield {
      type: 'message_end',
      finish_reason: script.finishReason ?? 'stop',
      ...(script.usage ? { usage: script.usage } : {}),
    };
  }

  estimateTokens(_text: string): number {
    return 0;
  }

  async countTokens(_text: string): Promise<number> {
    return 0;
  }

  expectMessagesOfRole(role: Message['role']): Message[] {
    if (!this.lastRequest) return [];
    return this.lastRequest.messages.filter((m) => m.role === role);
  }
}
