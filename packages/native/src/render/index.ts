// Rendering engine public surface.
//
// Re-exports the engine classes (shared by the Rust addon and TS fallback),
// plus the `RenderCore` loader helpers.

export type {
  RenderCore,
  RenderBackend,
  SpinnerDef,
} from './core.js';
export type { Cell, CellPatch, Screen as ScreenType } from './screen.js';
export type { EasingName, SpringOptions, TweenOptions } from './motion.js';
export type { SchedulerMode, FrameStats } from './scheduler.js';
export type { PerfMetrics } from './perf.js';
export type {
  TerminalInfo,
  TerminalKind,
  TerminalCapabilities,
} from './terminal.js';

export { TsRenderCore } from './ts-render.js';
export {
  loadRenderCore,
  getRenderCore,
  isRenderBackend,
  resetRenderCore,
} from './loader.js';

export { FrameScheduler, FRAME_INTERVALS_MS, MAX_FRAME_TIME_MS } from './scheduler.js';
export { RenderCache } from './cache.js';
export {
  Screen,
  DoubleBuffer,
  diffCells,
  type Cell as ScreenCell,
  BLANK_CELL,
  makeCell,
  isSameCell,
} from './screen.js';
export { StreamBuffer, renderPatches } from './stream.js';
export {
  Tween,
  Spring,
  ease,
  MOTION,
  isEasingName,
  type EasingFn,
} from './motion.js';
export {
  Spinner,
  Blink,
  Pulse,
  Typewriter,
  AnimationClock,
  SPINNER_FRAMES,
  type SpinnerFrames,
} from './animation.js';
export {
  measureWidth,
  charWidth,
  truncate,
  wrapText,
  countLines,
  fnv1a,
  rowHash,
} from './unicode.js';
export {
  styleToSgr,
  styleToSgrParams,
  styleKey,
  isStyleEmpty,
  SGR_RESET,
  rgb,
  indexed,
  basic,
  type Color,
  type Style,
  type BasicColorName,
} from './style.js';
export { detectTerminal } from './terminal.js';
export { PerformanceMonitor } from './perf.js';
