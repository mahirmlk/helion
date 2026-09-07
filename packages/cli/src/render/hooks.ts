// React hooks over the shared render runtime.
//
// These hooks animate Ink components by subscribing to the process-wide
// `AnimationLoop`. Every hook unsubscribes on unmount and when its animation
// completes, so the loop only runs while something is actually moving.

import { render } from '@helion/native';
import { useEffect, useRef, useState } from 'react';
import { animationLoop } from './runtime.js';

const { Blink, MOTION, Pulse, SPINNER_FRAMES, Spinner, Tween } = render;
type EasingName = render.EasingName;

type Easing = EasingName;

function subscribe(listener: (dtMs: number, nowMs: number) => void): () => void {
  return animationLoop.subscribe(listener);
}

/** Drive a `Spinner` and return the current glyph. The AnimationLoop ticks at
 *  60fps but spinner frames only change at the spinner's fps, so advancing is
 *  throttled: setFrame fires at most once per frame interval. */
export function useSpinner(frames: readonly string[] = SPINNER_FRAMES.dots, fps = 12): string {
  const [frame, setFrame] = useState(frames[0] ?? '');
  useEffect(() => {
    const spinner = new Spinner(frames, fps);
    setFrame(spinner.frame());
    const frameIntervalMs = 1000 / fps;
    let sinceLastAdvance = 0;
    return subscribe((dt) => {
      sinceLastAdvance += dt;
      if (sinceLastAdvance < frameIntervalMs) return;
      const advanced = spinner.advance(sinceLastAdvance);
      sinceLastAdvance = 0;
      setFrame(advanced);
    });
  }, [frames, fps]);
  return frame;
}

/**
 * Tween a numeric value. Returns `{ value, done }`; the loop subscription is
 * torn down as soon as the tween finishes so finished tweens cost nothing.
 */
export function useTween(
  from: number,
  to: number,
  durationMs = MOTION.standard.durationMs,
  easing: Easing = MOTION.standard.easing,
): { value: number; done: boolean } {
  const [state, setState] = useState(() => {
    const tween = new Tween({ from, to, durationMs, easing });
    return { value: tween.value(), done: tween.done() };
  });

  useEffect(() => {
    const tween = new Tween({ from, to, durationMs, easing });
    const initial = { value: tween.value(), done: tween.done() };
    setState(initial);
    if (initial.done) return;
    const unsub = subscribe((dt) => {
      tween.advance(dt);
      const next = { value: tween.value(), done: tween.done() };
      setState(next);
      if (next.done) unsub();
    });
    return unsub;
  }, [from, to, durationMs, easing]);

  return state;
}

/**
 * Animate a container width between 0 and `targetWidth` when `open` flips.
 * When collapsing, animates from the current rendered width down to 0 so the
 * panel visibly slides instead of vanishing.
 */
export function useAnimatedWidth(
  open: boolean,
  targetWidth: number,
  durationMs = MOTION.panel.durationMs,
  easing: Easing = MOTION.panel.easing,
): number {
  const [width, setWidth] = useState(() => (open ? targetWidth : 0));
  const widthRef = useRef(width);
  widthRef.current = width;
  const prev = useRef({ open, targetWidth });

  useEffect(() => {
    const wasOpen = prev.current.open;
    const wasTarget = prev.current.targetWidth;
    prev.current = { open, targetWidth };
    const from = wasOpen === open ? widthRef.current : wasOpen ? wasTarget : 0;
    const to = open ? targetWidth : 0;
    if (Math.abs(from - to) < 0.5) {
      setWidth(to);
      return;
    }
    const tween = new Tween({ from, to, durationMs, easing });
    const unsub = subscribe((dt) => {
      tween.advance(dt);
      setWidth(tween.value());
      if (tween.done()) unsub();
    });
    return unsub;
  }, [open, targetWidth, durationMs, easing]);

  return width;
}

/** Two-phase on/off blink (e.g. a caret). */
export function useBlink(periodMs = 1000, onFraction = 0.5): boolean {
  const [on, setOn] = useState(() => new Blink(60, onFraction, periodMs).on());
  useEffect(() => {
    const blink = new Blink(60, onFraction, periodMs);
    setOn(blink.on());
    return subscribe((dt) => setOn(blink.advance(dt)));
  }, [periodMs, onFraction]);
  return on;
}

/**
 * Smooth 0..1..0 oscillation. Map it to opacity/characters for a pulse effect.
 * Pass `active: false` to park the animation: no loop subscription is held
 * (zero idle cost) and the value stays at its resting position.
 */
export function usePulse(periodMs = 1600, active = true): number {
  const [value, setValue] = useState(() => (active ? new Pulse(periodMs).value() : 1));
  useEffect(() => {
    if (!active) return;
    const pulse = new Pulse(periodMs);
    setValue(pulse.value());
    return subscribe((dt) => setValue(pulse.advance(dt)));
  }, [periodMs, active]);
  return active ? value : 1;
}
