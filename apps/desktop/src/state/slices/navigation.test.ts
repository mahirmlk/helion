import { beforeEach, describe, expect, it } from 'vitest';
import { useAppStore } from '../store.js';
import { HOME_ROUTE, parseRoute, routeKey } from './navigation.js';

beforeEach(() => {
  useAppStore.setState({
    route: { name: 'chat', sessionId: '' },
    navPast: [],
    navFuture: [],
  });
});

describe('navigation slice', () => {
  it('navigate pushes the current route onto the past stack', () => {
    useAppStore.getState().navigate({ name: 'home' });
    expect(useAppStore.getState().route).toEqual({ name: 'home' });
    expect(useAppStore.getState().navPast).toEqual([{ name: 'chat', sessionId: '' }]);
    expect(useAppStore.getState().navFuture).toEqual([]);
  });

  it('navigate to the same route is a no-op', () => {
    useAppStore.getState().navigate({ name: 'home' });
    useAppStore.getState().navigate({ name: 'home' });
    expect(useAppStore.getState().navPast).toHaveLength(1);
  });

  it('back returns to the previous route and forward reapplies it', () => {
    const { navigate, back, forward } = useAppStore.getState();
    navigate({ name: 'home' });
    navigate({ name: 'projects' });
    back();
    expect(useAppStore.getState().route).toEqual({ name: 'home' });
    forward();
    expect(useAppStore.getState().route).toEqual({ name: 'projects' });
  });

  it('back at the start of history does nothing', () => {
    useAppStore.getState().back();
    expect(useAppStore.getState().route).toEqual({ name: 'chat', sessionId: '' });
  });

  it('forward at the end of history does nothing', () => {
    useAppStore.getState().forward();
    expect(useAppStore.getState().navFuture).toEqual([]);
  });

  it('navigate clears the future stack', () => {
    const { navigate, back } = useAppStore.getState();
    navigate({ name: 'home' });
    back();
    expect(useAppStore.getState().navFuture).toHaveLength(1);
    navigate({ name: 'files' });
    expect(useAppStore.getState().navFuture).toEqual([]);
  });
});

describe('parseRoute', () => {
  it('falls back to home for unknown values', () => {
    expect(parseRoute(undefined)).toEqual(HOME_ROUTE);
    expect(parseRoute(null)).toEqual(HOME_ROUTE);
    expect(parseRoute('chat')).toEqual(HOME_ROUTE);
    expect(parseRoute({ name: 'nope' })).toEqual(HOME_ROUTE);
    expect(parseRoute(42)).toEqual(HOME_ROUTE);
  });

  it('parses valid routes', () => {
    expect(parseRoute({ name: 'chat', sessionId: 's1' })).toEqual({
      name: 'chat',
      sessionId: 's1',
    });
    expect(parseRoute({ name: 'chat' })).toEqual(HOME_ROUTE);
    expect(parseRoute({ name: 'files' })).toEqual({ name: 'files' });
    expect(parseRoute({ name: 'settings', section: 'appearance' })).toEqual({
      name: 'settings',
      section: 'appearance',
    });
    expect(parseRoute({ name: 'settings', section: 'bogus' })).toEqual({
      name: 'settings',
      section: 'general',
    });
  });

  it('routeKey distinguishes parameterised routes', () => {
    expect(routeKey({ name: 'chat', sessionId: 'a' })).toBe('chat:a');
    expect(routeKey({ name: 'chat', sessionId: 'b' })).toBe('chat:b');
    expect(routeKey({ name: 'settings', section: 'about' })).toBe('settings:about');
    expect(routeKey({ name: 'home' })).toBe('home');
  });
});
