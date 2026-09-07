import { describe, expect, it } from 'vitest';
import { MOTION, Spring, Tween, ease } from '../src/render/motion.js';

describe('easing', () => {
  it('clamps endpoints', () => {
    expect(ease('linear', 0)).toBe(0);
    expect(ease('linear', 1)).toBe(1);
    expect(ease('linear', 1.5)).toBe(1);
    expect(ease('linear', -1)).toBe(0);
  });

  it('easeOutCubic overshoots none but spans 0..1', () => {
    for (let i = 0; i <= 10; i++) {
      const v = ease('easeOutCubic', i / 10);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});

describe('Tween', () => {
  it('interpolates from -> to over the duration', () => {
    const tween = new Tween({ from: 0, to: 100, durationMs: 1000, easing: 'easeInOutCubic' });
    tween.advance(500);
    const mid = tween.value();
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(100);
    tween.advance(500);
    expect(tween.done()).toBe(true);
    expect(tween.value()).toBe(100);
  });

  it('never runs past the end', () => {
    const tween = new Tween({ from: 0, to: 10, durationMs: 100 });
    tween.advance(1000);
    expect(tween.value()).toBe(10);
    expect(tween.done()).toBe(true);
  });
});

describe('Spring', () => {
  it('settles at the target', () => {
    const spring = new Spring({ target: 10, initialValue: 0 });
    for (let i = 0; i < 400; i++) spring.advance(16);
    expect(spring.settled()).toBe(true);
    expect(spring.value()).toBeCloseTo(10, 2);
  });

  it('responds to setTarget', () => {
    const spring = new Spring({ target: 0, initialValue: 0 });
    spring.setTarget(50);
    for (let i = 0; i < 400; i++) spring.advance(16);
    expect(spring.settled()).toBe(true);
    expect(spring.value()).toBeCloseTo(50, 2);
  });
});

describe('MOTION tokens', () => {
  it('refer to real easings', () => {
    for (const spec of Object.values(MOTION)) {
      expect(typeof ease(spec.easing, 0.5)).toBe('number');
    }
  });
});
