import { useEffect, useMemo, useState } from 'react';
import type React from 'react';
import { SETTINGS_SECTIONS, type SettingsSection } from '../../state/slices/navigation.js';
import { useAppStore } from '../../state/store.js';
import { type ThemeSetting, getThemeSetting, subscribeToTheme } from '../../state/theme.js';
import { Button, Input } from '../../ui/index.js';
import { AboutPage } from '../settings/AboutPage.js';
import { AdvancedPage } from '../settings/AdvancedPage.js';
import { AgentPage } from '../settings/AgentPage.js';
import { AppearancePage } from '../settings/AppearancePage.js';
import { GeneralPage } from '../settings/GeneralPage.js';
import { KeyboardPage } from '../settings/KeyboardPage.js';
import { MemoryPage } from '../settings/MemoryPage.js';
import { ModelsPage } from '../settings/ModelsPage.js';
import { NotificationsPage } from '../settings/NotificationsPage.js';
import { PermissionsPage } from '../settings/PermissionsPage.js';
import { PrivacyPage } from '../settings/PrivacyPage.js';
import { ProvidersPage } from '../settings/ProvidersPage.js';
import { ToolsPage } from '../settings/ToolsPage.js';
import { WorkspacePage } from '../settings/WorkspacePage.js';
import '../settings/settings.css';

const SECTION_LABEL: Record<SettingsSection, string> = {
  general: 'General',
  appearance: 'Appearance',
  models: 'Models',
  providers: 'Providers',
  agent: 'Agent',
  tools: 'Tools',
  permissions: 'Permissions',
  memory: 'Memory & Context',
  workspace: 'Workspace',
  keyboard: 'Keyboard',
  notifications: 'Notifications',
  privacy: 'Privacy',
  advanced: 'Advanced',
  about: 'About',
};

function SettingsNavList({
  section,
  onSelect,
}: {
  section: SettingsSection;
  onSelect: (section: SettingsSection) => void;
}): React.ReactElement {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      SETTINGS_SECTIONS.filter(
        (name) =>
          needle.length === 0 ||
          SECTION_LABEL[name].toLowerCase().includes(needle) ||
          name.toLowerCase().includes(needle),
      ),
    [needle],
  );

  return (
    <>
      <Input
        className="settings-nav-search"
        aria-label="Search settings sections"
        placeholder="Search settings…"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {visible.length === 0 ? (
        <p className="settings-nav-empty">No sections match “{query.trim()}”.</p>
      ) : (
        visible.map((name) => (
          <button
            key={name}
            type="button"
            className={
              name === section ? 'settings-nav-item settings-nav-item-active' : 'settings-nav-item'
            }
            aria-current={name === section ? 'page' : undefined}
            onClick={() => onSelect(name)}
          >
            {SECTION_LABEL[name]}
          </button>
        ))
      )}
    </>
  );
}

/**
 * Compact searchable section list that takes the session column's place
 * while Settings is open on wide/medium windows (HELION_SHIP §6/§7.8).
 * The rail and the back path stay available; the content column below
 * renders without its own duplicate nav.
 */
export function SettingsSectionColumn(): React.ReactElement {
  const route = useAppStore((s) => s.route);
  const navigate = useAppStore((s) => s.navigate);
  const sessionId = useAppStore((s) => s.id);
  const section: SettingsSection = route.name === 'settings' ? route.section : 'general';

  return (
    <div className="settings-section-column">
      <p className="settings-column-title">Settings</p>
      <SettingsNavList
        section={section}
        onSelect={(name) => navigate({ name: 'settings', section: name })}
      />
      <Button
        variant="ghost"
        size="sm"
        onClick={() => navigate({ name: 'chat', sessionId: sessionId ?? '' })}
      >
        Back to chat
      </Button>
    </div>
  );
}

export type SettingsViewProps = {
  /** True when AppShell renders the section column beside the content. */
  externalNav?: boolean | undefined;
};

export function SettingsView({ externalNav = false }: SettingsViewProps = {}): React.ReactElement {
  const route = useAppStore((s) => s.route);
  const navigate = useAppStore((s) => s.navigate);
  const [, setTheme] = useState<ThemeSetting>(() => getThemeSetting());

  useEffect(() => subscribeToTheme(setTheme), []);

  const section: SettingsSection = route.name === 'settings' ? route.section : 'general';

  return (
    <main className="settings-view">
      <div className="settings-layout">
        {externalNav ? null : (
          <nav className="settings-nav" aria-label="Settings sections">
            <SettingsNavList
              section={section}
              onSelect={(name) => navigate({ name: 'settings', section: name })}
            />
          </nav>
        )}
        <div className="settings-content">
          {section === 'general' ? <GeneralPage /> : null}
          {section === 'appearance' ? <AppearancePage /> : null}
          {section === 'models' ? <ModelsPage /> : null}
          {section === 'providers' ? <ProvidersPage /> : null}
          {section === 'agent' ? <AgentPage /> : null}
          {section === 'tools' ? <ToolsPage /> : null}
          {section === 'permissions' ? <PermissionsPage /> : null}
          {section === 'memory' ? <MemoryPage /> : null}
          {section === 'workspace' ? <WorkspacePage /> : null}
          {section === 'keyboard' ? <KeyboardPage /> : null}
          {section === 'notifications' ? <NotificationsPage /> : null}
          {section === 'privacy' ? <PrivacyPage /> : null}
          {section === 'advanced' ? <AdvancedPage /> : null}
          {section === 'about' ? <AboutPage /> : null}
        </div>
      </div>
    </main>
  );
}
