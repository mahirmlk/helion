// Direct-to-buffer streaming renderer for the CLI hot-path.
//
// Consumes `AgentEvent`s and writes rendered output straight to a terminal
// stream, bypassing React/Ink entirely. `text_delta` events go into a
// `StreamBuffer`; a frame tick (default 60fps) diffs the grid and blits the
// changed rows as raw ANSI. This is the performance path for streaming token
// output — Ink stays out of the frame loop.
//
// When the output stream is not a TTY (piped), the painter degrades to writing
// plain text deltas so redirected output stays clean.

import type { AgentEvent } from '@helion/agent-core';
import { describeVerification } from '@helion/agent-core';
import { render } from '@helion/native';

const { StreamBuffer, basic } = render;

export type StreamPainterOptions = {
  cols?: number;
  rows?: number;
  fps?: number;
  stdout?: NodeJS.WritableStream;
  /** Force plain-text output even on a TTY (used in tests). */
  plain?: boolean;
};

const TOOL_STYLE = { fg: basic('brightBlack') };
const THINKING_STYLE = { fg: basic('brightBlack') };
const GHOST_STYLE = { fg: basic('cyan') };

export class StreamPainter {
  private readonly stdout: NodeJS.WritableStream;
  private readonly buffer: InstanceType<typeof StreamBuffer>;
  private readonly intervalMs: number;
  private readonly plain: boolean;
  private timer: ReturnType<typeof setInterval> | null = null;
  private dirty = false;

  constructor(opts: StreamPainterOptions = {}) {
    this.stdout = opts.stdout ?? process.stdout;
    this.plain = opts.plain ?? !(this.stdout as { isTTY?: boolean }).isTTY;
    this.buffer = new StreamBuffer(
      opts.cols ?? (this.stdout as { columns?: number }).columns ?? 80,
      opts.rows ?? (this.stdout as { rows?: number }).rows ?? 24,
    );
    this.intervalMs = Math.round(1000 / Math.max(1, opts.fps ?? 60));

    // Guard against EPIPE when output is piped (e.g. `helion run --stream | head`).
    // Without this, a broken pipe throws an unhandled exception in the flush timer.
    // The `on` check keeps this working with minimal test doubles for stdout.
    const onError = (this.stdout as Partial<NodeJS.WritableStream>).on;
    if (typeof onError === 'function') {
      onError.call(this.stdout, 'error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EPIPE') return;
        throw err;
      });
    }
  }

  onEvent(ev: AgentEvent): void {
    if (this.plain) {
      this.onEventPlain(ev);
      return;
    }
    switch (ev.type) {
      case 'session_start':
        this.buffer.write(`\n▶ session ${ev.session_id} (${ev.model})\n`, TOOL_STYLE);
        this.dirty = true;
        break;
      case 'status':
        this.buffer.write(
          ev.status === 'thinking' ? '\n··· thinking\n' : `\n··· ${ev.status} ${ev.tool}\n`,
          TOOL_STYLE,
        );
        this.dirty = true;
        break;
      case 'tool_call_delta':
        // The arguments are still streaming in; the call is painted when it
        // is complete.
        break;
      case 'plan_proposed':
        this.buffer.write(`\n[plan] ${ev.steps.length} step(s)\n`, TOOL_STYLE);
        this.dirty = true;
        break;
      case 'text_delta':
        this.buffer.write(ev.delta);
        this.dirty = true;
        break;
      case 'message_start':
        this.buffer.write('\n');
        this.dirty = true;
        break;
      case 'message_end':
        this.buffer.write('\n');
        this.dirty = true;
        break;
      case 'tool_call_start':
        this.buffer.write(`\n[tool] ${ev.name}\n`, TOOL_STYLE);
        this.dirty = true;
        break;
      case 'tool_call_end':
        this.buffer.write(`\n[tool] ${ev.name} args=${JSON.stringify(ev.arguments)}\n`, TOOL_STYLE);
        this.dirty = true;
        break;
      case 'permission_required':
        this.buffer.write(`\n[?] permission: ${ev.request.kind}\n`, TOOL_STYLE);
        this.dirty = true;
        break;
      case 'permission_resolved':
        this.buffer.write(`\n[?] permission ${ev.decision}\n`, TOOL_STYLE);
        this.dirty = true;
        break;
      case 'permission_decision':
        // Policy checks are recorded for the trace/audit log. Prompted
        // decisions already have their own visible events.
        break;
      case 'run_metrics':
        // Timing is shown on demand with /perf, not in the live stream.
        break;
      case 'tool_result':
        if (ev.is_error) {
          this.buffer.write(`[tool] ${ev.name} failed\n`, TOOL_STYLE);
          this.dirty = true;
        }
        break;
      case 'usage':
        this.buffer.write(
          `\n[tokens:${ev.token_source}] in=${ev.input_tokens} cache-read=${ev.cache_read_input_tokens ?? 0} cache-write=${ev.cache_creation_input_tokens ?? 0} out=${ev.output_tokens} cost=${ev.cost_source === 'catalog_estimate' ? `$${ev.cost_usd.toFixed(4)} estimate` : 'unavailable'}\n`,
          TOOL_STYLE,
        );
        this.dirty = true;
        break;
      case 'compaction':
        this.buffer.write(
          `\n[compact] ${ev.before_tokens} → ${ev.after_tokens} tokens\n`,
          TOOL_STYLE,
        );
        this.dirty = true;
        break;
      case 'error':
        this.buffer.write(`\n[error] ${ev.error.message}\n`);
        this.dirty = true;
        break;
      case 'session_end':
        this.buffer.write('\n');
        this.dirty = true;
        break;
      case 'thinking_delta':
        this.buffer.write(ev.delta, THINKING_STYLE);
        this.dirty = true;
        break;
      case 'thinking_end':
        this.buffer.write('\n');
        this.dirty = true;
        break;
      case 'plan_step_status':
        this.buffer.write(`\n[plan] step ${ev.stepIndex}: ${ev.status}\n`, TOOL_STYLE);
        this.dirty = true;
        break;
      case 'verification':
        this.buffer.write(`\n[verify] ${describeVerification(ev.result)}\n`, TOOL_STYLE);
        this.dirty = true;
        break;
      case 'edit_ghost':
        if (ev.ready && ev.preview) {
          this.buffer.write(`\n[ghost] ${ev.name}: ${ev.preview.slice(0, 80)}…\n`, GHOST_STYLE);
          this.dirty = true;
        }
        break;
      default: {
        // Every event variant is painted above. A new one has to be handled
        // deliberately rather than silently ignored, so this line must fail
        // to compile when a variant is added.
        const _exhaustive: never = ev;
        void _exhaustive;
      }
    }
  }

  start(): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => this.flush(), this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.flush();
  }

  /** Blit the pending diff, if any. Idempotent between events. */
  flush(): void {
    if (this.plain) return;
    if (!this.dirty) return;
    const ansi = this.buffer.blit();
    if (ansi.length > 0) this.stdout.write(ansi);
    this.dirty = false;
  }

  clear(): void {
    this.buffer.clear();
    this.dirty = true;
  }

  get dirtyRows(): number {
    return this.buffer.dirtyRows();
  }

  private onEventPlain(ev: AgentEvent): void {
    switch (ev.type) {
      case 'session_start':
        this.stdout.write(`\n▶ session ${ev.session_id} (${ev.model})\n`);
        break;
      case 'status':
        this.stdout.write(
          ev.status === 'thinking' ? '\n··· thinking\n' : `\n··· ${ev.status} ${ev.tool}\n`,
        );
        break;
      case 'tool_call_delta':
        // The arguments are still streaming in; the call is printed when it
        // is complete.
        break;
      case 'plan_proposed':
        this.stdout.write(`\n[plan] ${ev.steps.length} step(s)\n`);
        break;
      case 'text_delta':
        this.stdout.write(ev.delta);
        break;
      case 'message_start':
        this.stdout.write('\n');
        break;
      case 'message_end':
        this.stdout.write('\n');
        break;
      case 'tool_call_start':
        this.stdout.write(`\n[tool] ${ev.name}\n`);
        break;
      case 'tool_call_end':
        this.stdout.write(`\n[tool] ${ev.name} args=${JSON.stringify(ev.arguments)}\n`);
        break;
      case 'permission_required':
        this.stdout.write(`\n[?] permission: ${ev.request.kind}\n`);
        break;
      case 'permission_resolved':
        this.stdout.write(`\n[?] permission ${ev.decision}\n`);
        break;
      case 'permission_decision':
        break;
      case 'run_metrics':
        break;
      case 'tool_result':
        if (ev.is_error) this.stdout.write(`[tool] ${ev.name} failed\n`);
        break;
      case 'usage':
        this.stdout.write(
          `\n[tokens:${ev.token_source}] in=${ev.input_tokens} cache-read=${ev.cache_read_input_tokens ?? 0} cache-write=${ev.cache_creation_input_tokens ?? 0} out=${ev.output_tokens} cost=${ev.cost_source === 'catalog_estimate' ? `$${ev.cost_usd.toFixed(4)} estimate` : 'unavailable'}\n`,
        );
        break;
      case 'compaction':
        this.stdout.write(`\n[compact] ${ev.before_tokens} → ${ev.after_tokens} tokens\n`);
        break;
      case 'error':
        this.stdout.write(`\n[error] ${ev.error.message}\n`);
        break;
      case 'session_end':
        this.stdout.write('\n');
        break;
      case 'thinking_delta':
        this.stdout.write(ev.delta);
        break;
      case 'thinking_end':
        this.stdout.write('\n');
        break;
      case 'plan_step_status':
        this.stdout.write(`\n[plan] step ${ev.stepIndex}: ${ev.status}\n`);
        break;
      case 'verification':
        this.stdout.write(`\n[verify] ${describeVerification(ev.result)}\n`);
        break;
      case 'edit_ghost':
        if (ev.ready && ev.preview) {
          this.stdout.write(`\n[ghost] ${ev.name}: ${ev.preview.slice(0, 80)}…\n`);
        }
        break;
      default: {
        // Every event variant is printed above. A new one has to be handled
        // deliberately rather than silently ignored, so this line must fail
        // to compile when a variant is added.
        const _exhaustive: never = ev;
        void _exhaustive;
      }
    }
  }
}
