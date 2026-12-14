import { useEffect, useState } from 'react';
import type React from 'react';
import type { Density } from '../../state/slices/settings.js';
import { useAppStore } from '../../state/store.js';
import {
  type ThemeSetting,
  getThemeSetting,
  setThemeSetting,
  subscribeToTheme,
} from '../../state/theme.js';
import { SegmentedControl, Slider, Toggle } from '../../ui/index.js';
import {
  ACCENT_PRESETS,
  DEFAULT_ACCENT,
  applyAccent,
  applyDensity,
  applyFontScale,
  applyMotion,
  getAccentPreset,
} from './apply-appearance.js';
import { DisabledControl, SettingsPage, SettingsRow, SettingsSection } from './fields.js';
import { prefBool, prefNumber, prefString } from './prefs.js';
import './settings.css';

const THEME_OPTIONS: { value: ThemeSetting; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

const DENSITY_OPTIONS: { value: Density; label: string }[] = [
  { value: 'compact', label: 'Compact' },
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'spacious', label: 'Spacious' },
];

const MOTION_OPTIONS: { value: 'full' | 'reduced' | 'off'; label: string }[] = [
  { value: 'full', label: 'Full' },
  { value: 'reduced', label: 'Reduced' },
  { value: 'off', label: 'Off' },
];

export function AppearancePage(): React.ReactElement {
  const density = useAppStore((s) => s.density);
  const setDensity = useAppStore((s) => s.setDensity);
  const prefs = useAppStore((s) => s.prefs);
  const setPref = useAppStore((s) => s.setPref);

  const [theme, setTheme] = useState<ThemeSetting>(() => getThemeSetting());
  useEffect(() => subscribeToTheme(setTheme), []);

  const accentId = prefString(prefs, 'accent', DEFAULT_ACCENT);
  const fontScale = prefNumber(prefs, 'fontScale', 1);
  const motion = prefString(prefs, 'motion', 'full');

  useEffect(() => {
    applyDensity(density);
  }, [density]);

  useEffect(() => {
    applyAccent(getAccentPreset(accentId));
  }, [accentId]);

  useEffect(() => {
    applyFontScale(fontScale);
  }, [fontScale]);

  useEffect(() => {
    if (motion === 'reduced' || motion === 'off') {
      applyMotion(motion);
    } else {
      applyMotion('full');
    }
  }, [motion]);

  return (
    <SettingsPage title="Appearance">
      <SettingsSection title="Theme">
        <SettingsRow title="Theme" description="Default is Light. System follows your OS.">
          <SegmentedControl
            aria-label="Theme"
            options={THEME_OPTIONS}
            value={theme}
            onChange={setThemeSetting}
          />
        </SettingsRow>
        <SettingsRow
          title="Accent"
          description="Accent color for buttons, focus rings, and highlights."
        >
          <div className="settings-swatch-row" role="radiogroup" aria-label="Accent color">
            <button
              type="button"
              role="radio"
              aria-checked={accentId === DEFAULT_ACCENT}
              aria-label="Default accent"
              className={
                accentId === DEFAULT_ACCENT
                  ? 'settings-swatch settings-swatch-selected'
                  : 'settings-swatch'
              }
              style={{ background: 'var(--hl-accent)' }}
              onClick={() => setPref('accent', DEFAULT_ACCENT)}
            />
            {ACCENT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={accentId === preset.id}
                aria-label={`${preset.label} accent`}
                className={
                  accentId === preset.id
                    ? 'settings-swatch settings-swatch-selected'
                    : 'settings-swatch'
                }
                style={{ background: preset.accent }}
                onClick={() => setPref('accent', preset.id)}
              />
            ))}
          </div>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Density">
        <SettingsRow title="Density" description="Spacing throughout the app.">
          <SegmentedControl
            aria-label="Density"
            options={DENSITY_OPTIONS}
            value={density}
            onChange={setDensity}
          />
        </SettingsRow>
        <SettingsRow title="Font size" description="Scales interface text.">
          <Slider
            aria-label="Font size"
            min={0.85}
            max={1.25}
            step={0.05}
            value={fontScale}
            onChange={(event) => setPref('fontScale', Number(event.target.value))}
          />
        </SettingsRow>
        <p className="settings-font-preview" style={{ fontSize: `calc(14px * ${fontScale})` }}>
          Aa — The quick brown fox jumps over the lazy dog.
        </p>
      </SettingsSection>

      <SettingsSection title="Motion">
        <SettingsRow
          title="Motion"
          description="Reduced respects your system setting; Off disables animation entirely."
        >
          <SegmentedControl
            aria-label="Motion"
            options={MOTION_OPTIONS}
            value={motion === 'reduced' || motion === 'off' ? motion : 'full'}
            onChange={(value) => setPref('motion', value)}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Layout">
        <SettingsRow
          title="Remember pane sizes"
          description="Sidebar and utility panel widths are restored on launch."
        >
          <DisabledControl reason="Panel layout preferences are not applied yet.">
            <Toggle
              checked={prefBool(prefs, 'rememberPanes', true)}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <SettingsRow
          title="Remember open tabs"
          description="Editor tab persistence is not connected yet."
        >
          <DisabledControl reason="Editor tab preferences are not applied yet.">
            <Toggle
              checked={prefBool(prefs, 'rememberTabs', true)}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <SettingsRow
          title="Remember utility panel"
          description="Utility panel restoration is not connected yet."
        >
          <DisabledControl reason="Utility panel preferences are not applied yet.">
            <Toggle
              checked={prefBool(prefs, 'rememberUtility', true)}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <p className="settings-hint">
          These saved preferences do not change layout restoration yet.
        </p>
      </SettingsSection>
    </SettingsPage>
  );
}
