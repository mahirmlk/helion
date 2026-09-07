// Frame scheduler — pacing for the rendering loop.
//
// Modes adapt to workload:
//   - idle      5-15 FPS  (nothing animated; minimize CPU)
//   - streaming ~30 FPS   (token deltas; balance smoothness and throughput)
//   - animation 60 FPS    (spinners, tweens, transitions)
//   - `none`              (scheduler reports a frame is never due; rendering is
//                          suspended entirely until mode changes)
//
// The scheduler accumulates delta-time and only signals a frame when the
// configured interval has elapsed, coalescing burst updates and dropping
// nothing silently lost.

export type SchedulerMode = 'idle' | 'streaming' | 'animation' | 'none';

export const FRAME_INTERVALS_MS: Record<SchedulerMode, number> = {
  idle: 1000 / 10,
  streaming: 1000 / 30,
  animation: 1000 / 60,
  none: Number.POSITIVE_INFINITY,
};

/**
 * Consecutive frames slower than this mark a dropped frame (hitch). Used by
 * the performance monitor to flag stalls, not to drop work.
 */
export const MAX_FRAME_TIME_MS = 50;

export type FrameStats = {
  intervalMs: number;
  frames: number;
  dropped: number;
  fps: number;
  dirtyRows: number;
  renderTimeMs: number;
};

export type FrameReport = {
  due: boolean;
  elapsedMs: number;
  dropped: number;
  mode: SchedulerMode;
};

export class FrameScheduler {
  private mode: SchedulerMode;
  private accumulatorMs = 0;
  private lastDueMs = 0;
  frameCount = 0;
  dropped = 0;
  private renderTimeMs = 0;
  dirtyRows = 0;

  constructor(mode: SchedulerMode = 'animation') {
    this.mode = mode;
  }

  setMode(mode: SchedulerMode): void {
    this.mode = mode;
    this.accumulatorMs = 0;
  }

  modeNow(): SchedulerMode {
    return this.mode;
  }

  intervalMs(): number {
    return FRAME_INTERVALS_MS[this.mode];
  }

  /**
   * Feed a delta-time and ask whether a frame is due. When suspended
   * (`none`) this never reports due.
   */
  shouldRender(dtMs: number): boolean {
    if (dtMs <= 0) return false;
    const interval = this.intervalMs();
    if (interval === Number.POSITIVE_INFINITY) return false;
    this.accumulatorMs += dtMs;
    if (this.accumulatorMs >= interval) {
      // Coalesce: consume whole intervals, counting each as a dropped frame
      // beyond the first so a long idle gap doesn't trigger a frame storm.
      const missed = Math.floor(this.accumulatorMs / interval) - 1;
      this.dropped += Math.max(0, missed);
      this.accumulatorMs %= interval;
      if (dtMs > MAX_FRAME_TIME_MS) this.dropped += 1;
      this.frameCount += 1;
      this.lastDueMs = dtMs;
      return true;
    }
    return false;
  }

  /** Wrap-up a rendered frame; records how long rendering took. */
  completeFrame(renderTimeMs: number, dirtyRows: number): void {
    this.renderTimeMs = renderTimeMs;
    this.dirtyRows = dirtyRows;
  }

  /**
   * Force a frame regardless of the accumulator (e.g. before a blocking
   * action so stale output doesn't linger). Does nothing in `none` mode.
   */
  poke(): boolean {
    if (this.mode === 'none') return false;
    this.lastDueMs = 0;
    return true;
  }

  stats(): FrameStats {
    return {
      intervalMs: this.intervalMs(),
      frames: this.frameCount,
      dropped: this.dropped,
      fps: this.intervalMs() === Number.POSITIVE_INFINITY ? 0 : 1000 / this.intervalMs(),
      dirtyRows: this.dirtyRows,
      renderTimeMs: this.renderTimeMs,
    };
  }
}
