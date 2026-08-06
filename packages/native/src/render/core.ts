// The RenderCore contract — the Rust napi-rs addon implements this and the
// TypeScript fallback (`./ts-render.ts`) satisfies the same interface, so
// callers never depend on which backend is loaded.

import { AnimationClock, SPINNER_FRAMES, Spinner, Blink, Pulse, Typewriter } from './animation.js';
import { RenderCache } from './cache.js';
import {
  type EasingName,
  type SpringOptions,
  type TweenOptions,
  Spring,
  Tween,
  ease,
} from './motion.js';
import { PerformanceMonitor } from './perf.js';
import { type SchedulerMode, FrameScheduler } from './scheduler.js';
import { type Cell, type CellPatch, type Screen, DoubleBuffer } from './screen.js';
import { type TerminalInfo, detectTerminal } from './terminal.js';
import { countLines, measureWidth, truncate, wrapText } from './unicode.js';

export type RenderBackend = 'rust' | 'ts';

export type SpinnerDef = { readonly frames?: readonly string[]; readonly fps?: number };

export interface RenderCore {
  readonly backend: RenderBackend;

  // Unicode engine
  measureWidth(text: string): number;
  truncate(text: string, maxWidth: number): string;
  wrapText(text: string, width: number): string[];
  countLines(text: string, width: number): number;

  // Motion design
  ease(name: EasingName, t: number): number;
  createTween(opts: TweenOptions): Tween;
  createSpring(opts: SpringOptions): Spring;

  // Animation engine
  createSpinner(frames?: readonly string[], fps?: number): Spinner;
  createClock(): AnimationClock;

  // Frame scheduling
  createScheduler(mode?: SchedulerMode): FrameScheduler;

  // Render cache
  createCache<T>(capacity?: number): RenderCache<T>;

  // Screen / double buffer / incremental diff
  createScreen(cols: number, rows: number): Screen;
  createDoubleBuffer(cols: number, rows: number): DoubleBuffer;
  diffCells(prev: readonly Cell[], next: readonly Cell[], row?: number): CellPatch[];

  // Terminal + perf
  detectTerminal(env: Readonly<Record<string, string | undefined>>): TerminalInfo;
  createPerfMonitor(): PerformanceMonitor;
}

export type {
  Cell,
  CellPatch,
  EasingName,
  SchedulerMode,
  Screen,
  TweenOptions,
  TerminalInfo,
  SpringOptions,
};

export {
  AnimationClock,
  SPINNER_FRAMES,
  detectTerminal,
  countLines,
  measureWidth,
  truncate,
  wrapText,
  ease,
};