import { loadJson, saveJson } from './persist.js';

const STORAGE_KEY = 'helion.models.recent.v1';
const LIMIT = 5;

export function getRecentModels(): string[] {
  const stored = loadJson<unknown>(STORAGE_KEY, []);
  if (!Array.isArray(stored)) return [];
  return stored
    .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    .slice(0, LIMIT);
}

export function pushRecentModel(model: string): void {
  const trimmed = model.trim();
  if (trimmed.length === 0) return;
  const next = [trimmed, ...getRecentModels().filter((entry) => entry !== trimmed)].slice(0, LIMIT);
  saveJson(STORAGE_KEY, next);
}
