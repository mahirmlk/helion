export const tokens = {
  spacing: {
    xs: 4,
    sm: 8,
    md: 16,
    lg: 24,
    xl: 32,
  },
  radius: {
    sm: 4,
    md: 8,
    lg: 12,
  },
  font: {
    mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    sans: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  },
  panels: {
    minSideWidth: 20,
    maxSideWidth: 45,
    centerMinWidth: 40,
    footerHeight: 1,
  },
} as const;

export type Tokens = typeof tokens;
