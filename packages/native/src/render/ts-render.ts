// TypeScript fallback implementation of RenderCore.
//
// Used when the Rust napi-rs addon is not built (the default on this machine
// until the MSVC linker is present). It is functionally equivalent to the Rust
// addon and is what the TUI runs against today.

import { AnimationClock, Spinner } from './animation.js';
import { RenderCache } from './cache.js';
import { type RenderCore, type SpinnerDef } from './core.js';
import { type SpringOptions, type TweenOptions, Spring, Tween, ease } from './motion.js';
import { PerformanceMonitor } from './perf.js';
import { type SchedulerMode, FrameScheduler } from './scheduler.js';
import { type Cell, type CellPatch, diffCells as diffCellsImpl, DoubleBuffer, Screen } from './screen.js';
import { detectTerminal } from './terminal.js';
import { countLines, measureWidth, truncate, wrapText } from './unicode.js';

export class TsRenderCore implements RenderCore {
  readonly backend = 'ts' as const;

  measureWidth(text: string): number {
    return measureWidth(text);
  }

  truncate(text: string, maxWidth: number): string {
    return truncate(text, maxWidth);
  }

  wrapText(text: string, width: number): string[] {
    return wrapText(text, width);
  }

  countLines(text: string, width: number): number {
    return countLines(text, width);
  }

  ease(name: Parameters<RenderCore['ease']>[0], t: number): number {
    return ease(name, t);
  }

  createTween(opts: TweenOptions): Tween {
    return new Tween(opts);
  }

  createSpring(opts: SpringOptions): Spring {
    return new Spring(opts);
  }

  createSpinner(frames?: readonly string[], fps?: number): Spinner {
    return new Spinner(frames, fps);
  }

  createClock(): AnimationClock {
    return new AnimationClock();
  }

  createScheduler(mode?: SchedulerMode): FrameScheduler {
    return new FrameScheduler(mode);
  }

  createCache<T>(capacity?: number): RenderCache<T> {
    return new RenderCache<T>(capacity);
  }

  createScreen(cols: number, rows: number): Screen {
    return new Screen(cols, rows);
  }

  createDoubleBuffer(cols: number, rows: number): DoubleBuffer {
    return new DoubleBuffer(cols, rows);
  }

  diffCells(prev: readonly Cell[], next: readonly Cell[], row = 0): CellPatch[] {
    return diffCellsImpl(prev, next, row);
  }

  detectTerminal(env: Readonly<Record<string, string | undefined>>) {
    return detectTerminal(env);
  }

  createPerfMonitor(): PerformanceMonitor {
    return new PerformanceMonitor();
  }
}
