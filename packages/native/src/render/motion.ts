// Motion design primitives: easing curves, tween and spring physics.
//
// All motion is time-based (delta-time driven) so animation speed is
// independent of the host's variable frame rate. Both the Rust addon and this
// TypeScript fallback share the same easing math.

export type EasingName =
  | 'linear'
  | 'easeInQuad'
  | 'easeOutQuad'
  | 'easeInOutQuad'
  | 'easeInCubic'
  | 'easeOutCubic'
  | 'easeInOutCubic'
  | 'easeInOutSine'
  | 'easeOutBack'
  | 'easeOutElastic';

export type EasingFn = (t: number) => number;

export function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

const EASINGS: Record<EasingName, EasingFn> = {
  linear: (t) => t,
  easeInQuad: (t) => t * t,
  easeOutQuad: (t) => t * (2 - t),
  easeInOutQuad: (t) => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t),
  easeInCubic: (t) => t * t * t,
  easeOutCubic: (t) => {
    const u = t - 1;
    return u * u * u + 1;
  },
  easeInOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1),
  easeInOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  easeOutBack: (t) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
  },
  easeOutElastic: (t) => {
    const c4 = (2 * Math.PI) / 3;
    if (t === 0) return 0;
    if (t === 1) return 1;
    return 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
  },
};

export function isEasingName(name: string): name is EasingName {
  return name in EASINGS;
}

export function ease(name: EasingName, t: number): number {
  return EASINGS[name](clamp01(t));
}

export function easeCore(name: EasingName, progress01: number, power: number): number {
  const t = clamp01(progress01);
  switch (name) {
    case 'linear':
      return t;
    case 'easeInQuad':
      return t * t;
    case 'easeOutQuad':
      return t * (2 - t);
    case 'easeInOutQuad':
      return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
    case 'easeInCubic':
      return t ** power;
    case 'easeOutCubic':
      return 1 - (1 - t) ** power;
    default:
      return t;
  }
}

export type TweenOptions = {
  from: number;
  to: number;
  durationMs: number;
  easing?: EasingName;
};

export class Tween {
  readonly from: number;
  readonly to: number;
  readonly durationMs: number;
  readonly easing: EasingName;
  elapsedMs = 0;

  constructor(opts: TweenOptions) {
    this.from = opts.from;
    this.to = opts.to;
    this.durationMs = Math.max(0, opts.durationMs);
    this.easing = opts.easing ?? 'easeOutCubic';
  }

  /** Advance by a positive delta-time and return the interpolated value. */
  advance(dtMs: number): number {
    this.elapsedMs = Math.min(this.durationMs, this.elapsedMs + Math.max(0, dtMs));
    return this.value();
  }

  progress(): number {
    return this.durationMs === 0 ? 1 : clamp01(this.elapsedMs / this.durationMs);
  }

  value(): number {
    return this.from + (this.to - this.from) * ease(this.easing, this.progress());
  }

  done(): boolean {
    return this.elapsedMs >= this.durationMs;
  }

  value01(): number {
    return ease(this.easing, this.progress());
  }
}

export type SpringOptions = {
  target: number;
  stiffness?: number;
  damping?: number;
  mass?: number;
  initialValue?: number;
  initialVelocity?: number;
};

const DEFAULT_STIFFNESS = 180;
const DEFAULT_DAMPING = 14;
const DEFAULT_MASS = 1;

export class Spring {
  private target: number;
  private pos: number;
  private vel: number;
  readonly stiffness: number;
  readonly damping: number;
  readonly mass: number;

  constructor(opts: SpringOptions) {
    this.target = opts.target;
    this.stiffness = opts.stiffness ?? DEFAULT_STIFFNESS;
    this.damping = opts.damping ?? DEFAULT_DAMPING;
    this.mass = opts.mass ?? DEFAULT_MASS;
    this.pos = opts.initialValue ?? opts.target;
    this.vel = opts.initialVelocity ?? 0;
  }

  /** Advance the spring by `dtMs` seconds-fraction and return current value. */
  advance(dtMs: number): number {
    const dt = Math.max(0, dtMs) / 1000;
    const acc = (-this.stiffness * (this.pos - this.target) - this.damping * this.vel) / this.mass;
    this.vel += acc * dt;
    this.pos += this.vel * dt;
    return this.pos;
  }

  /** Advance with clamped sub-steps for stability at large frame deltas. */
  advanceStable(dtMs: number): number {
    const steps = Math.max(1, Math.ceil(dtMs / 16));
    const step = dtMs / steps;
    for (let i = 0; i < steps; i++) this.advance(step);
    return this.pos;
  }

  value(): number {
    return this.pos;
  }

  setTarget(target: number): void {
    this.target = target;
  }

  settled(tolerance = 0.001): boolean {
    return Math.abs(this.pos - this.target) < tolerance && Math.abs(this.vel) < tolerance;
  }
}

/** Named motion specs the UI can reference without tuning physics inline. */
export const MOTION = {
  fast: { durationMs: 120, easing: 'easeOutCubic' },
  standard: { durationMs: 200, easing: 'easeOutCubic' },
  expressive: { durationMs: 280, easing: 'easeOutBack' },
  panel: { durationMs: 220, easing: 'easeInOutCubic' },
} as const satisfies Record<string, { durationMs: number; easing: EasingName }>;
