import type { SettingValue } from '../../state/slices/settings.js';

export type Prefs = Record<string, SettingValue>;

export function prefString(prefs: Prefs, key: string, fallback: string): string {
  const value = prefs[key];
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

export function prefBool(prefs: Prefs, key: string, fallback: boolean): boolean {
  const value = prefs[key];
  return typeof value === 'boolean' ? value : fallback;
}

export function prefNumber(prefs: Prefs, key: string, fallback: number): number {
  const value = prefs[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
