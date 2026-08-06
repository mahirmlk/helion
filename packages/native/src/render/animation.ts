// Time-based animation engine: spinners, blink, pulse and typewriter.
//
// Animations are driven by a shared monotonic clock and advanced with
// delta-times, never frame counts, so they run at identical speed across the
// CLI, tests and (eventually) the Rust addon.

export type SpinnerFrames = {
  dots: readonly string[];
  braille: readonly string[];
  arrows: readonly string[];
  line: readonly string[];
  bounce: readonly string[];
  clock: readonly string[];
};

export const SPINNER_FRAMES: SpinnerFrames = {
  dots: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
  braille: ['⠁', '⠂', '⠄', '⡀', '⢀', '⠠', '⠐', '⠈'],
  arrows: ['←', '↖', '↑', '↗', '→', '↘', '↓', '↙'],
  line: ['─', '━', '─', '━'],
  bounce: ['⣀', '⣠', '⣤', '⣦', '⣶', '⣷', '⣿'],
  clock: ['◜', '◝', '◞', '◟'],
};

export class Spinner {
  private readonly frames: readonly string[];
  readonly frameDurationMs: number;
  private elapsedMs = 0;

  constructor(frames: readonly string[] = SPINNER_FRAMES.dots, fps = 12) {
    this.frames = frames.length > 0 ? frames : SPINNER_FRAMES.dots;
    this.frameDurationMs = fps > 0 ? 1000 / fps : 1000 / 12;
  }

  /** Advance by `dtMs` and return the current frame glyph. */
  advance(dtMs: number): string {
    this.elapsedMs += Math.max(0, dtMs);
    return this.frame();
  }

  frame(): string {
    const idx = Math.floor(this.elapsedMs / this.frameDurationMs) % this.frames.length;
    return this.frames[idx]!;
  }

  index(): number {
    return Math.floor(this.elapsedMs / this.frameDurationMs) % this.frames.length;
  }

  reset(): void {
    this.elapsedMs = 0;
  }
}

/** Two-phase on/off animation, e.g. a blinking caret. */
export class Blink {
  readonly periodMs: number;
  private elapsedMs = 0;

  constructor(fps = 60, onFraction = 0.5, periodMs = 1000) {
    this.periodMs = periodMs;
    this.onFraction = onFraction;
    this.fps = fps;
  }

  private readonly onFraction: number;
  private readonly fps: number;

  advance(dtMs: number): boolean {
    this.elapsedMs += Math.max(0, dtMs);
    return this.on();
  }

  on(): boolean {
    const phase = (this.elapsedMs % this.periodMs) / this.periodMs;
    return phase < this.onFraction;
  }
}

/** Smooth 0..1..0 oscillation for emphasis (pulse / glow). */
export class Pulse {
  readonly periodMs: number;
  private elapsedMs = 0;

  constructor(periodMs = 1600) {
    this.periodMs = Math.max(1, periodMs);
  }

  advance(dtMs: number): number {
    this.elapsedMs += Math.max(0, dtMs);
    return this.value();
  }

  /** Returns 0..1 peaking at the midpoint of each period. */
  value(): number {
    const phase = (this.elapsedMs % this.periodMs) / this.periodMs;
    return 0.5 - 0.5 * Math.cos(2 * Math.PI * phase);
  }
}

/** Progressive text reveal (typing effect), time-driven. */
export class Typewriter {
  private readonly text: string;
  readonly charsPerMs: number;
  private elapsedMs = 0;

  constructor(text: string, charsPerSecond = 24) {
    this.text = text;
    this.charsPerMs = charsPerSecond > 0 ? charsPerSecond / 1000 : 24 / 1000;
  }

  advance(dtMs: number): string {
    this.elapsedMs += Math.max(0, dtMs);
    return this.visible();
  }

  visible(): string {
    const count = Math.min(this.text.length, Math.floor(this.elapsedMs * this.charsPerMs));
    return this.text.slice(0, count);
  }

  done(): boolean {
    return this.visible().length >= this.text.length;
  }

  /** Number of chars revealed (0..text.length). */
  progress(): number {
    return this.visible().length;
  }
}

/**
 * Shared monotonic animation clock. `tick` is typically driven by the frame
 * scheduler; tests can advance it deterministically.
 */
export class AnimationClock {
  private nowMs = 0;
  private ticks = 0;

  /** Advance the clock by `dtMs` and return the new timestamp. */
  tick(dtMs: number): number {
    this.nowMs += Math.max(0, dtMs);
    this.ticks += 1;
    return this.nowMs;
  }

  now(): number {
    return this.nowMs;
  }

  frameCount(): number {
    return this.ticks;
  }
}
