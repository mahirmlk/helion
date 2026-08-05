import { useCliStore } from '../state/store.js';
import { theme } from '../theme.js';

export function useTheme() {
  // Subscribe to theme changes so React re-renders when the theme is switched.
  const _themeId = useCliStore((s) => s.themeId);
  void _themeId;
  return theme;
}
