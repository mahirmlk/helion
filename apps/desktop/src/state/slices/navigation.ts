import type { StateCreator } from 'zustand';
import type { AppStore } from '../types.js';

export const SETTINGS_SECTIONS = [
  'general',
  'appearance',
  'models',
  'providers',
  'agent',
  'tools',
  'permissions',
  'memory',
  'workspace',
  'keyboard',
  'notifications',
  'privacy',
  'advanced',
  'about',
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export type Route =
  | { name: 'home' }
  | { name: 'chat'; sessionId: string }
  | { name: 'projects' }
  | { name: 'files' }
  | { name: 'activity' }
  | { name: 'artifacts' }
  | { name: 'tasks' }
  | { name: 'settings'; section: SettingsSection };

export type NavigationState = {
  route: Route;
  navPast: Route[];
  navFuture: Route[];
  navigate(route: Route): void;
  back(): void;
  forward(): void;
};

export const HOME_ROUTE: Route = { name: 'home' };

const HISTORY_LIMIT = 50;

export function routeKey(route: Route): string {
  switch (route.name) {
    case 'chat':
      return `chat:${route.sessionId}`;
    case 'settings':
      return `settings:${route.section}`;
    default:
      return route.name;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isSettingsSection(value: unknown): value is SettingsSection {
  return typeof value === 'string' && (SETTINGS_SECTIONS as readonly string[]).includes(value);
}

export function parseRoute(value: unknown): Route {
  if (!isRecord(value)) return HOME_ROUTE;
  switch (value.name) {
    case 'home':
      return HOME_ROUTE;
    case 'chat':
      return typeof value.sessionId === 'string'
        ? { name: 'chat', sessionId: value.sessionId }
        : HOME_ROUTE;
    case 'projects':
      return { name: 'projects' };
    case 'files':
      return { name: 'files' };
    case 'activity':
      return { name: 'activity' };
    case 'artifacts':
      return { name: 'artifacts' };
    case 'tasks':
      return { name: 'tasks' };
    case 'settings':
      return isSettingsSection(value.section)
        ? { name: 'settings', section: value.section }
        : { name: 'settings', section: 'general' };
    default:
      return HOME_ROUTE;
  }
}

export const createNavigationSlice: StateCreator<AppStore, [], [], NavigationState> = (
  set,
  get,
) => ({
  route: { name: 'chat', sessionId: '' },
  navPast: [],
  navFuture: [],

  navigate(route) {
    if (routeKey(route) === routeKey(get().route)) return;
    const past = [...get().navPast, get().route];
    set({
      route,
      navPast: past.length > HISTORY_LIMIT ? past.slice(past.length - HISTORY_LIMIT) : past,
      navFuture: [],
    });
  },

  back() {
    const { navPast, route, navFuture } = get();
    const previous = navPast[navPast.length - 1];
    if (!previous) return;
    set({
      route: previous,
      navPast: navPast.slice(0, -1),
      navFuture: [route, ...navFuture].slice(0, HISTORY_LIMIT),
    });
  },

  forward() {
    const { navPast, route, navFuture } = get();
    const next = navFuture[0];
    if (!next) return;
    set({
      route: next,
      navPast: [...navPast, route].slice(-HISTORY_LIMIT),
      navFuture: navFuture.slice(1),
    });
  },
});
