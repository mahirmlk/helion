import { Agent, type runLoop } from './agent.js';
import type { AgentEvent } from './events.js';
import { observeRun } from './observability.js';
import type { Message, ToolCall } from './types.js';

export type PlanStep = {
  id: string;
  tool: string;
  args: unknown;
  rationale: string;
};

const PLAN_TOOL_RESULT = 'Plan proposed; this step was not executed. Approve the plan to run it.';

type RunLoopFn = typeof runLoop;

export class PlanAgent extends Agent {
  private readonly rationales = new Map<string, string>();
  private steps: PlanStep[] = [];

  override async *run(messages: Message[]): AsyncIterable<AgentEvent> {
    const { runLoop } = (await import('./agent.js')) as { runLoop: RunLoopFn };
    this.steps = [];
    const provider = this.provider;
    const tools = this.tools;
    const systemPrompt = this.systemPrompt;
    const cwd = this.cwd;
    const env = this.env;
    const abortSignal = this.abortSignal;
    const sessionId = this.sessionId;
    const sessionStore = this.sessionStore;
    const traceStore = this.traceStore;
    const auditStore = this.auditStore;
    const contextManager = this.contextManager;
    const summarizer = this.summarizer;
    const repoMap = this.repoMap;
    const maxTokens = this.maxTokens;
    const temperature = this.temperature;
    yield* runLoop({
      provider,
      tools,
      systemPrompt,
      ...(this.rules ? { rules: this.rules } : {}),
      maxSteps: 1,
      cwd,
      env,
      abortSignal,
      sessionId,
      sessionStore,
      ...(traceStore ? { traceStore } : {}),
      ...(auditStore ? { auditStore } : {}),
      emitRunMetrics: this.emitRunMetrics,
      ...(this.runId !== undefined ? { runId: this.runId } : {}),
      ...(this.traceId !== undefined ? { traceId: this.traceId } : {}),
      contextManager,
      summarizer,
      repoMap,
      maxTokens,
      ...(temperature !== undefined ? { temperature } : {}),
      initialMessages: messages,
      usage: this.usage,
      budgetExceededHalt: this.budgetExceededHalt,
      ...(this.cacheStrategy ? { cacheStrategy: this.cacheStrategy } : {}),
      ...(this.onToolCallDelta ? { onToolCallDelta: this.onToolCallDelta } : {}),
      ...(this.onToolCallEnd ? { onToolCallEnd: this.onToolCallEnd } : {}),
      ...(this.relatedFilesProvider ? { relatedFilesProvider: this.relatedFilesProvider } : {}),
      ...(this.staleReadPruning !== undefined ? { staleReadPruning: this.staleReadPruning } : {}),
      ...(this.dynamicToolSelection ? { dynamicToolSelection: true } : {}),
      executeToolCall: (call) => this.planToolCall(call),
      // All calls for the turn are answered before one proposal is emitted,
      // and the run ends once after the whole turn. Ending from the first call
      // would leave later calls unanswered in the stored transcript.
      afterToolTurn: (finish) => ({
        events: [
          {
            type: 'plan_proposed',
            steps: this.steps,
            text: '',
          },
          {
            type: 'message_end',
            finish_reason: 'plan',
          },
        ],
        end: finish('plan'),
      }),
      onSessionWrite: (write) => this.trackSessionWrite(write),
    });
  }

  private async *planToolCall(
    call: ToolCall,
  ): AsyncIterable<{ event: AgentEvent | null; message: Message | null }> {
    const step: PlanStep = {
      id: call.id,
      tool: call.name,
      args: call.arguments,
      rationale: this.rationales.get(call.id) ?? '',
    };
    this.steps.push(step);
    yield {
      event: null,
      // The assistant message carrying the call is persisted before the plan
      // path ends. Answer it explicitly so the stored transcript is valid and
      // a resume cannot replay a step that was never approved.
      message: {
        role: 'tool',
        tool_call_id: call.id,
        name: call.name,
        content: PLAN_TOOL_RESULT,
      },
    };
  }

  withRationale(callId: string, rationale: string): this {
    this.rationales.set(callId, rationale);
    return this;
  }
}

/**
 * Executes a previously-proposed plan (approved by the user) one step at a
 * time. Each step is a real tool call routed through the standard permission
 * gate, so a step touches nothing it is not allowed to. Step transitions are
 * surfaced as `plan_step_status` events so the UI can show a kanban.
 */
export class PlanExecutor extends Agent {
  async *runSteps(planId: string, steps: PlanStep[]): AsyncIterable<AgentEvent> {
    const runId = this.runId ?? localId('run');
    const traceId = this.traceId ?? localId('trace');
    yield* observeRun(this.runStepsInner(planId, steps), {
      runId,
      traceId,
      sessionId: this.sessionId,
      cwd: this.cwd,
      ...(this.traceStore ? { traceStore: this.traceStore } : {}),
      ...(this.auditStore ? { auditStore: this.auditStore } : {}),
      emitMetrics: this.emitRunMetrics,
    });
  }

  private async *runStepsInner(planId: string, steps: PlanStep[]): AsyncIterable<AgentEvent> {
    yield { type: 'session_start', session_id: this.sessionId, model: this.provider.model };
    let failed = 0;
    let aborted = this.abortSignal.aborted;
    for (let i = 0; i < steps.length; i++) {
      if (aborted || this.abortSignal.aborted) {
        aborted = true;
        break;
      }
      const step = steps[i]!;
      yield {
        type: 'plan_step_status',
        planId,
        stepId: step.id,
        stepIndex: i,
        status: 'running',
      };
      const call: ToolCall = { id: step.id, name: step.tool, arguments: step.args };
      yield { type: 'tool_call_start', id: step.id, name: step.tool };
      yield { type: 'tool_call_end', id: step.id, name: step.tool, arguments: step.args };
      let isError = true;
      for await (const { event } of this.executeToolCall(call)) {
        if (event.type === 'tool_result') isError = event.is_error;
        yield event;
      }
      if (this.abortSignal.aborted) aborted = true;
      if (isError) failed += 1;
      yield {
        type: 'plan_step_status',
        planId,
        stepId: step.id,
        stepIndex: i,
        status: isError ? 'error' : 'done',
      };
      if (aborted) break;
    }
    // A run has exactly one terminal event. The plan execution ends with
    // one: the run is over whether the steps succeeded or not.
    yield {
      type: 'session_end',
      reason: aborted ? 'aborted' : failed > 0 ? 'error' : 'completed',
      ...(!aborted && failed > 0
        ? {
            message: `${failed} of ${steps.length} plan step(s) failed`,
            error: {
              message: `${failed} of ${steps.length} plan step(s) failed`,
              code: 'plan_step_failed',
            },
          }
        : {}),
    };
  }
}

function localId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
