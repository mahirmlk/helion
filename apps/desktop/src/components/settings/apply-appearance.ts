import type { Density } from '../../state/slices/settings.js';

export type MotionSetting = 'full' | 'reduced' | 'off';

export type AccentPreset = {
  id: string;
  label: string;
  accent: string;
  hover: string;
  soft: string;
  border: string;
};

export const DEFAULT_ACCENT = 'default';

export const ACCENT_PRESETS: AccentPreset[] = [
  {
    id: 'violet',
    label: 'Violet',
    accent: 'rgb(124 92 226)',
    hover: 'rgb(109 76 213)',
    soft: 'rgb(240 237 253)',
    border: 'rgb(214 206 250)',
  },
  {
    id: 'ocean',
    label: 'Ocean',
    accent: 'rgb(8 111 161)',
    hover: 'rgb(7 96 139)',
    soft: 'rgb(228 243 250)',
    border: 'rgb(187 224 240)',
  },
  {
    id: 'forest',
    label: 'Forest',
    accent: 'rgb(22 140 78)',
    hover: 'rgb(18 120 66)',
    soft: 'rgb(230 245 236)',
    border: 'rgb(188 228 204)',
  },
  {
    id: 'rose',
    label: 'Rose',
    accent: 'rgb(214 51 108)',
    hover: 'rgb(190 43 95)',
    soft: 'rgb(252 233 240)',
    border: 'rgb(246 199 216)',
  },
  {
    id: 'amber',
    label: 'Amber',
    accent: 'rgb(191 112 10)',
    hover: 'rgb(168 98 9)',
    soft: 'rgb(252 242 224)',
    border: 'rgb(245 218 175)',
  },
];

export function getAccentPreset(id: string): AccentPreset | null {
  if (id === DEFAULT_ACCENT) return null;
  return ACCENT_PRESETS.find((preset) => preset.id === id) ?? null;
}

const ACCENT_PROPERTIES = [
  '--hl-border-focus',
  '--hl-accent',
  '--hl-accent-hover',
  '--hl-accent-soft',
  '--hl-accent-border',
] as const;

export function applyAccent(preset: AccentPreset | null): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (preset === null) {
    for (const property of ACCENT_PROPERTIES) root.style.removeProperty(property);
    return;
  }
  root.style.setProperty(
    '--hl-accent',
    `light-dark(${preset.hover}, color-mix(in srgb, ${preset.accent} 46%, white))`,
  );
  root.style.setProperty('--hl-border-focus', 'var(--hl-accent)');
  root.style.setProperty(
    '--hl-accent-hover',
    'color-mix(in srgb, var(--hl-accent) 80%, var(--hl-text))',
  );
  root.style.setProperty(
    '--hl-accent-soft',
    `light-dark(${preset.soft}, color-mix(in srgb, var(--hl-accent) 14%, var(--hl-bg)))`,
  );
  root.style.setProperty(
    '--hl-accent-border',
    `light-dark(${preset.border}, color-mix(in srgb, var(--hl-accent) 45%, var(--hl-bg)))`,
  );
}

export function applyDensity(density: Density): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.density = density;
}

export function applyFontScale(scale: number): void {
  if (typeof document === 'undefined') return;
  document.documentElement.style.setProperty('--user-font-scale', String(scale));
}

export function applyMotion(setting: MotionSetting): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.motion = setting;
}
