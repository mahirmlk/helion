import type React from 'react';
import { Badge, Button } from '../../ui/index.js';
import { DisabledControl, SettingsPage, SettingsSection } from './fields.js';
import { useAppInfo } from './useAppInfo.js';

const REPO_URL = 'https://github.com/helion-ai/helion';

export function AboutPage(): React.ReactElement {
  const appInfo = useAppInfo();

  return (
    <SettingsPage title="About">
      <SettingsSection title="Helion">
        <p className="settings-prose">
          A dual-interface AI agent harness for cloud and local models.
        </p>
        <p className="settings-prose">
          <Badge variant="accent">
            {appInfo !== null ? `helion v${appInfo.version}` : 'helion'}
          </Badge>
        </p>
      </SettingsSection>

      <SettingsSection title="Runtime">
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">Agent runtime</span>
            <span className="settings-row-description">Sidecar process driving sessions.</span>
          </div>
          <span>{appInfo !== null ? `v${appInfo.version}` : '—'}</span>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">Desktop runtime</span>
            <span className="settings-row-description">Rust shell version.</span>
          </div>
          <span>{appInfo !== null ? appInfo.rustVersion : '—'}</span>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">Framework</span>
            <span className="settings-row-description">Desktop shell.</span>
          </div>
          <span>Tauri 2</span>
        </div>
      </SettingsSection>

      <SettingsSection title="Links">
        <div className="settings-actions">
          <a className="hl-link" href={REPO_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
          <a
            className="hl-link"
            href={`${REPO_URL}/blob/main/LICENSE`}
            target="_blank"
            rel="noreferrer"
          >
            License
          </a>
        </div>
      </SettingsSection>

      <SettingsSection title="Updates">
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">Check for updates</span>
            <span className="settings-row-description">
              Automatic updates are not wired up yet.
            </span>
          </div>
          <DisabledControl reason="Not yet available">
            <Button variant="secondary" size="sm" disabled>
              Check
            </Button>
          </DisabledControl>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-title">Release notes</span>
            <span className="settings-row-description">Read what changed in each version.</span>
          </div>
          <DisabledControl reason="Not yet available">
            <Button variant="secondary" size="sm" disabled>
              Open
            </Button>
          </DisabledControl>
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
