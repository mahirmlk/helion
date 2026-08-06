import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnimationLoop } from '../src/render/runtime.js';

describe('AnimationLoop', () => {
  let loop: AnimationLoop;

  beforeEach(() => {
    vi.useFakeTimers();
    loop = new AnimationLoop();
  });

  afterEach(() => {
    loop.dispose();
    vi.useRealTimers();
  });

  it('is idle until a subscriber registers', () => {
    expect(loop.subscriberCount).toBe(0);
    expect(loop.scheduler.modeNow()).toBe('idle');
  });

  it('enters animation mode and starts the clock on subscribe', () => {
    const listener = vi.fn();
    const unsub = loop.subscribe(listener);
    expect(loop.subscriberCount).toBe(1);
    expect(loop.scheduler.modeNow()).toBe('animation');

    loop.tick(17);
    loop.tick(34);
    expect(loop.clock.frameCount()).toBe(2);
    expect(listener).toHaveBeenCalledTimes(2);

    unsub();
    expect(loop.subscriberCount).toBe(0);
    expect(loop.scheduler.modeNow()).toBe('idle');
  });

  it('delivers delta-times and a monotonic now timestamp', () => {
    const deltas: number[] = [];
    const nows: number[] = [];
    const unsub = loop.subscribe((dt, now) => {
      deltas.push(dt);
      nows.push(now);
    });
    loop.tick(16);
    loop.tick(50);
    expect(deltas).toEqual([17, 34]);
    expect(nows[0]).toBeLessThan(nows[1]!);
    unsub();
  });

  it('clamps a huge frame delta to avoid runaway animation', () => {
    const deltas: number[] = [];
    const unsub = loop.subscribe((dt) => deltas.push(dt));
    loop.tick(16);
    loop.tick(10_000);
    expect(deltas[1]).toBe(250);
    unsub();
  });

  it('ticks the clock even when the scheduler throttles renders', () => {
    const unsub = loop.subscribe(() => {});
    for (let i = 1; i <= 5; i++) loop.tick(i * 16);
    expect(loop.clock.frameCount()).toBe(5);
    unsub();
  });

  it('reports perf metrics after frames', () => {
    const unsub = loop.subscribe(() => {});
    loop.tick(16);
    loop.tick(32);
    const metrics = loop.perfMetrics();
    expect(metrics.fps).toBeGreaterThan(0);
    expect(metrics.renderTimeMs).toBeGreaterThanOrEqual(0);
    unsub();
  });

  it('disposes cleanly and stops the timer', () => {
    const unsub = loop.subscribe(() => {});
    loop.dispose();
    expect(loop.subscriberCount).toBe(0);
    expect(loop.scheduler.modeNow()).toBe('idle');
    // unsubscribing after dispose must not throw
    expect(() => unsub()).not.toThrow();
  });
});
