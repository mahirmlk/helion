import type { HelionTheme, ThemeRegistry, ThemeRegistryOptions } from './types.js';

export function createThemeRegistry(opts: ThemeRegistryOptions = {}): ThemeRegistry {
  const byId = new Map<string, HelionTheme>();
  for (const t of opts.themes ?? []) {
    byId.set(t.id, t);
  }

  const defaultThemeId = opts.defaultThemeId ?? opts.themes?.[0]?.id ?? 'helion-dark';
  let currentId = defaultThemeId;

  const registry: ThemeRegistry = {
    register(theme) {
      byId.set(theme.id, theme);
    },

    list() {
      return Array.from(byId.values());
    },

    get(id) {
      return byId.get(id);
    },

    current() {
      const current = byId.get(currentId) ?? byId.get(defaultThemeId) ?? [...byId.values()][0];
      if (!current) {
        throw new Error('no themes registered');
      }
      return current;
    },

    set(id) {
      if (!byId.has(id)) {
        throw new Error(`unknown theme: ${id}`);
      }
      currentId = id;
    },

    currentId() {
      return currentId;
    },

    async save() {
      await opts.storage?.save({ currentThemeId: currentId });
    },

    async load() {
      const state = await opts.storage?.load();
      if (state && byId.has(state.currentThemeId)) {
        currentId = state.currentThemeId;
      }
    },
  };

  return registry;
}
