// TUI render runtime.
//
// Bridges the shared rendering engine (`@helion/native`) into the Ink TUI:
// one shared `AnimationClock` drives every animated component (spinners,
// tweens, blink, pulse) so frame pacing is consistent across the whole app,
// regardless of whether the Rust addon or the TypeScript fallback is loaded.
//
// The loop is demand-driven: it starts when the first component subscribes
// and stops when the last one leaves, so an idle TUI burns no CPU.

import { render } from '@helion/native';

const { AnimationClock, FrameScheduler, PerformanceMonitor, getRenderCore } = render;
type FrameStats = render.FrameStats;
type PerfMetrics = render.PerfMetrics;
type RenderCore = render.RenderCore;

export type FrameListener = (dtMs: number, nowMs: number) => void;

export class AnimationLoop {
  private readonly listeners = new Map<number, FrameListener>();
  private nextId = 1;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTs: number | null = null;
  readonly clock = new AnimationClock();
  readonly scheduler = new FrameScheduler('idle');
  readonly perf = new PerformanceMonitor();
  private readonly intervalMs = Math.round(1000 / 60);

  get subscriberCount(): number {
    return this.listeners.size;
  }

  subscribe(listener: FrameListener): () => void {
    const id = this.nextId++;
    this.listeners.set(id, listener);
    this.start();
    return () => {
      this.listeners.delete(id);
      if (this.listeners.size === 0) this.stop();
    };
  }

  /** Render one frame manually. Primarily for tests and headless runs. */
  tick(nowMs: number = performance.now()): void {
    const dt = this.lastTs === null ? this.intervalMs : Math.min(nowMs - this.lastTs, 250);
    this.lastTs = nowMs;
    this.clock.tick(dt);
    this.perf.beginFrame(nowMs);
    const due = this.scheduler.shouldRender(dt);
    if (due) {
      const startedAt = performance.now();
      for (const listener of this.listeners.values()) listener(dt, this.clock.now());
      this.perf.endFrame(performance.now() - startedAt, 0);
    } else {
      this.perf.endFrame(0, 0);
    }
  }

  flush(): void {
    for (const listener of this.listeners.values()) listener(0, this.clock.now());
  }

  perfStats(): FrameStats {
    return this.scheduler.stats();
  }

  perfMetrics(): PerfMetrics {
    return this.perf.sample();
  }

  private start(): void {
    if (this.timer !== null) return;
    if (this.scheduler.modeNow() !== 'animation') this.scheduler.setMode('animation');
    this.lastTs = null;
    this.timer = setInterval(() => this.tick(), this.intervalMs);
  }

  private stop(): void {
    if (this.timer === null) return;
    clearInterval(this.timer);
    this.timer = null;
    this.lastTs = null;
    this.scheduler.setMode('idle');
  }

  dispose(): void {
    this.stop();
    this.listeners.clear();
  }
}

/** Process-wide singleton so every component shares one clock. */
export const animationLoop = new AnimationLoop();

/**
 * The loaded rendering backend. Prefers the Rust napi addon when present and
 * falls back to the TypeScript engine automatically; all TUI code must go
 * through this instance so it never cares which backend is active.
 */
export const renderCore: RenderCore = getRenderCore();
