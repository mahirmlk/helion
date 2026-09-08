import { useEffect, useState } from 'react';
import type React from 'react';
import {
  SETTINGS_SECTIONS,
  type SettingsSection,
} from '../../state/slices/navigation.js';
import { useAppStore } from '../../state/store.js';
import {
  getThemeSetting,
  subscribeToTheme,
  type ThemeSetting,
} from '../../state/theme.js';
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

export function SettingsView(): React.ReactElement {
  const route = useAppStore((s) => s.route);
  const navigate = useAppStore((s) => s.navigate);
  const [theme, setTheme] = useState<ThemeSetting>(() => getThemeSetting());

  useEffect(() => subscribeToTheme(setTheme), []);

  const section: SettingsSection = route.name === 'settings' ? route.section : 'general';

  return (
    <main className="settings-view">
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {SETTINGS_SECTIONS.map((name) => (
            <button
              key={name}
              type="button"
              className={
                name === section
                  ? 'settings-nav-item settings-nav-item-active'
                  : 'settings-nav-item'
              }
              aria-current={name === section ? 'page' : undefined}
              onClick={() => navigate({ name: 'settings', section: name })}
            >
              {SECTION_LABEL[name]}
            </button>
          ))}
        </nav>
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
