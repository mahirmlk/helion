// Performance monitor — frame pacing, render cost, dirty-region and cache
// telemetry for debugging rendering health (see `/perf` in the CLI).

export type PerfMetrics = {
  fps: number;
  renderTimeMs: number;
  /** 95th-percentile render time over the rolling window. */
  p95RenderTimeMs: number;
  frameLatencyMs: number;
  dirtyRows: number;
  cacheHitRate: number;
  cpuPercent: number;
  memoryMb: number;
  queuedFrames: number;
};

const WINDOW = 60;

export class PerformanceMonitor {
  private renderTimes: number[] = [];
  private frameLatencies: number[] = [];
  private frameCount = 0;
  private dirtyTotal = 0;
  private dirtySamples = 0;
  private lastFps = 0;

  /** Call at the very start of a frame. */
  beginFrame(nowMs = Date.now()): void {
    this.frameCount += 1;
    if (this.frameLatencies.length >= WINDOW) this.frameLatencies.shift();
    this.frameLatencies.push(nowMs);
  }

  /** Call after rendering; `dirtyRows` is the number of changed regions. */
  endFrame(renderTimeMs: number, dirtyRows: number): void {
    if (this.renderTimes.length >= WINDOW) this.renderTimes.shift();
    this.renderTimes.push(renderTimeMs);
    this.dirtyTotal += dirtyRows;
    this.dirtySamples += 1;
  }

  /** Sampled current FPS over the rolling window. */
  fps(): number {
    if (this.frameLatencies.length < 2) return this.lastFps;
    const last = this.frameLatencies[this.frameLatencies.length - 1]!;
    const first = this.frameLatencies[0]!;
    const span = Math.max(1, last - first);
    const fps = ((this.frameLatencies.length - 1) * 1000) / span;
    this.lastFps = fps;
    return fps;
  }

  avgRenderTimeMs(): number {
    if (this.renderTimes.length === 0) return 0;
    return this.renderTimes.reduce((a, b) => a + b, 0) / this.renderTimes.length;
  }

  p95RenderTimeMs(): number {
    const sorted = [...this.renderTimes].sort((a, b) => a - b);
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    return sorted[idx]!;
  }

  avgDirtyRows(): number {
    return this.dirtySamples === 0 ? 0 : this.dirtyTotal / this.dirtySamples;
  }

  /** Full snapshot for the `/perf` debug command. */
  sample(opts?: { cacheHitRate?: number; queuedFrames?: number }): PerfMetrics {
    return {
      fps: Math.round(this.fps()),
      renderTimeMs: Math.round(this.avgRenderTimeMs() * 100) / 100,
      p95RenderTimeMs: Math.round(this.p95RenderTimeMs() * 100) / 100,
      frameLatencyMs: Math.round(this.avgFrameLatencyMs() * 100) / 100,
      dirtyRows: Math.round(this.avgDirtyRows() * 100) / 100,
      cacheHitRate: opts?.cacheHitRate ?? 0,
      cpuPercent: 0,
      memoryMb: Math.round(process.memoryUsage?.().heapUsed ?? 0) / 1024 / 1024,
      queuedFrames: opts?.queuedFrames ?? 0,
    };
  }

  private avgFrameLatencyMs(): number {
    if (this.frameLatencies.length < 2) return 0;
    let sum = 0;
    for (let i = 1; i < this.frameLatencies.length; i++) {
      sum += Math.max(0, this.frameLatencies[i]! - this.frameLatencies[i - 1]!);
    }
    return sum / (this.frameLatencies.length - 1);
  }
}
