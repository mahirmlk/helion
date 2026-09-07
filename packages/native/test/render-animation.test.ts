import { describe, expect, it } from 'vitest';
import {
  AnimationClock,
  Blink,
  Pulse,
  SPINNER_FRAMES,
  Spinner,
  Typewriter,
} from '../src/render/animation.js';

describe('Spinner', () => {
  it('cycles through frames at the configured rate', () => {
    const spinner = new Spinner(['a', 'b', 'c'], 10); // 100ms per frame
    expect(spinner.advance(0)).toBe('a');
    expect(spinner.advance(100)).toBe('b');
    expect(spinner.advance(200)).toBe('a'); // wraps back to index 0
  });

  it('has built-in frame sets', () => {
    expect(SPINNER_FRAMES.dots.length).toBeGreaterThan(0);
    expect(SPINNER_FRAMES.braille.length).toBeGreaterThan(0);
  });
});

describe('Blink', () => {
  it('toggles on/off', () => {
    const blink = new Blink(60, 0.5, 1000);
    expect(blink.advance(0)).toBe(true);
    expect(blink.advance(600)).toBe(false);
  });
});

describe('Pulse', () => {
  it('oscillates 0..1', () => {
    const pulse = new Pulse(1000);
    expect(pulse.value()).toBe(0);
    pulse.advance(500);
    expect(pulse.value()).toBeCloseTo(1, 2);
    pulse.advance(500);
    expect(pulse.value()).toBeCloseTo(0, 2);
  });
});

describe('Typewriter', () => {
  it('reveals text progressively', () => {
    const tw = new Typewriter('hello', 100); // 0.1 chars/ms
    expect(tw.advance(10)).toBe('h');
    expect(tw.advance(10)).toBe('he');
    tw.advance(1000);
    expect(tw.done()).toBe(true);
    expect(tw.visible()).toBe('hello');
  });
});

describe('AnimationClock', () => {
  it('is monotonic and counts ticks', () => {
    const clock = new AnimationClock();
    clock.tick(16);
    clock.tick(16);
    expect(clock.now()).toBe(32);
    expect(clock.frameCount()).toBe(2);
  });
});
