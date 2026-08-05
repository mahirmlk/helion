import { Agent, type runLoop } from './agent.js';
import type { AgentEvent } from './events.js';
import type { Message, ToolCall } from './types.js';

export type PlanStep = {
  id: string;
  tool: string;
  args: unknown;
  rationale: string;
};

type RunLoopFn = typeof runLoop;

export class PlanAgent extends Agent {
  private readonly rationales = new Map<string, string>();

  override async *run(messages: Message[]): AsyncIterable<AgentEvent> {
    const { runLoop } = (await import('./agent.js')) as { runLoop: RunLoopFn };
    const provider = this.provider;
    const tools = this.tools;
    const systemPrompt = this.systemPrompt;
    const cwd = this.cwd;
    const env = this.env;
    const abortSignal = this.abortSignal;
    const sessionId = this.sessionId;
    const sessionStore = this.sessionStore;
    const contextManager = this.contextManager;
    const summarizer = this.summarizer;
    const repoMap = this.repoMap;
    const maxTokens = this.maxTokens;
    const temperature = this.temperature;
    yield* runLoop({
      provider,
      tools,
      systemPrompt,
      maxSteps: 1,
      cwd,
      env,
      abortSignal,
      sessionId,
      sessionStore,
      contextManager,
      summarizer,
      repoMap,
      maxTokens,
      ...(temperature !== undefined ? { temperature } : {}),
      initialMessages: messages,
      executeToolCall: (call) => this.planToolCall(call),
    });
  }

  private async *planToolCall(
    call: ToolCall,
  ): AsyncIterable<{ event: AgentEvent; message: Message | null }> {
    const step: PlanStep = {
      id: call.id,
      tool: call.name,
      args: call.arguments,
      rationale: this.rationales.get(call.id) ?? '',
    };
    yield {
      event: {
        type: 'plan_proposed',
        steps: [step],
        text: '',
      },
      message: null,
    };
    yield {
      event: {
        type: 'message_end',
        finish_reason: 'plan',
      },
      message: null,
    };
    yield {
      event: { type: 'session_end', reason: 'plan' },
      message: null,
    };
  }

  withRationale(callId: string, rationale: string): this {
    this.rationales.set(callId, rationale);
    return this;
  }
}
