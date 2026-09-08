import { fuzzyFilter } from '../../lib/fuzzy.js';

export type PaletteItem = {
  id: string;
  group: string;
  label: string;
  hint?: string | undefined;
  run: () => void;
};

export type PaletteGroup = {
  group: string;
  items: PaletteItem[];
};

export function matchItems(items: readonly PaletteItem[], query: string): PaletteItem[] {
  return fuzzyFilter(items, query, (item) => item.label);
}

export function groupItems(items: readonly PaletteItem[]): PaletteGroup[] {
  const groups: PaletteGroup[] = [];
  const index = new Map<string, PaletteGroup>();
  for (const item of items) {
    const existing = index.get(item.group);
    if (existing) {
      existing.items.push(item);
    } else {
      const group: PaletteGroup = { group: item.group, items: [item] };
      index.set(item.group, group);
      groups.push(group);
    }
  }
  return groups;
}

export function flattenGroups(groups: readonly PaletteGroup[]): PaletteItem[] {
  return groups.flatMap((group) => group.items);
}
