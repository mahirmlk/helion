import { describe, expect, it } from 'vitest';
import { FrameScheduler } from '../src/render/scheduler.js';

describe('FrameScheduler', () => {
  it('renders at ~60fps in animation mode', () => {
    const s = new FrameScheduler('animation');
    expect(s.shouldRender(15)).toBe(false);
    expect(s.shouldRender(2)).toBe(true); // 17ms accumulated >= 16.67ms interval
  });

  it('coalesces bursts without a frame storm', () => {
    const s = new FrameScheduler('idle');
    // 5000ms of updates in one tick -> far fewer frames than 5s at 10fps.
    s.shouldRender(5000);
    expect(s.frameCount).toBeLessThanOrEqual(3);
  });

  it('suspends entirely in none mode', () => {
    const s = new FrameScheduler('none');
    expect(s.shouldRender(1000)).toBe(false);
    expect(s.poke()).toBe(false);
  });

  it('poke forces a frame in active modes', () => {
    const s = new FrameScheduler('streaming');
    expect(s.poke()).toBe(true);
  });

  it('tracks dropped frames for hitches', () => {
    const s = new FrameScheduler('animation');
    // A single 100ms hitch counts as dropped beyond the first frame.
    s.shouldRender(100);
    expect(s.dropped).toBeGreaterThan(0);
  });

  it('reports fps', () => {
    const s = new FrameScheduler('animation');
    expect(s.stats().fps).toBeCloseTo(60, 0);
  });
});
