const MEMORY_FALLBACK = new Map<string, string>();

function storage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    const probe = '__helion_probe__';
    window.localStorage.setItem(probe, probe);
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadString(key: string): string | null {
  const store = storage();
  if (store) {
    try {
      const value = store.getItem(key);
      if (value !== null) return value;
    } catch {
      return MEMORY_FALLBACK.get(key) ?? null;
    }
  }
  return MEMORY_FALLBACK.get(key) ?? null;
}

export function saveString(key: string, value: string): void {
  const store = storage();
  if (store) {
    try {
      store.setItem(key, value);
      return;
    } catch {
      MEMORY_FALLBACK.set(key, value);
      return;
    }
  }
  MEMORY_FALLBACK.set(key, value);
}

export function loadJson<T>(key: string, fallback: T): T {
  const raw = loadString(key);
  if (raw === null) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function saveJson<T>(key: string, value: T): void {
  saveString(key, JSON.stringify(value));
}

export function remove(key: string): void {
  const store = storage();
  if (store) store.removeItem(key);
  MEMORY_FALLBACK.delete(key);
}
