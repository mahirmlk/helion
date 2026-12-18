// TypeScript implementation of RenderCore, the supported product backend.

import { AnimationClock, Spinner } from './animation.js';
import { RenderCache } from './cache.js';
import type { RenderCore } from './core.js';
import { Spring, type SpringOptions, Tween, type TweenOptions, ease } from './motion.js';
import { PerformanceMonitor } from './perf.js';
import { FrameScheduler, type SchedulerMode } from './scheduler.js';
import {
  type Cell,
  type CellPatch,
  DoubleBuffer,
  Screen,
  diffCells as diffCellsImpl,
} from './screen.js';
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
