import { useCallback, useEffect, useState } from 'react';
import type React from 'react';

import { loadJson, saveJson } from '../../lib/persist.js';
import { pickProjectFolder } from '../../lib/project-dialog.js';
import { useAppStore } from '../../state/store.js';
import { Button, Dialog, IconLogoMark, Input } from '../../ui/index.js';

export const ONBOARDING_STORAGE_KEY = 'helion.onboarding.v1';

export type OnboardingDismissed = {
  dismissed: boolean;
  at: number;
};

export function loadOnboardingDismissed(): OnboardingDismissed {
  return loadJson<OnboardingDismissed>(ONBOARDING_STORAGE_KEY, { dismissed: false, at: 0 });
}

export function dismissOnboarding(): void {
  saveJson(ONBOARDING_STORAGE_KEY, { dismissed: true, at: Date.now() });
}

export function Onboarding(): React.ReactElement | null {
  const projects = useAppStore((s) => s.projects);
  const model = useAppStore((s) => s.model);
  const startSession = useAppStore((s) => s.startSession);
  const requested = useAppStore((s) => s.activeOverlay === 'onboarding');
  const closeOverlay = useAppStore((s) => s.closeOverlay);

  const [step, setStep] = useState(0);
  const [dismissed, setDismissed] = useState(() => loadOnboardingDismissed().dismissed);
  const [modelChoice, setModelChoice] = useState('');
  const [opening, setOpening] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const visible = requested || (!dismissed && projects.length === 0);

  useEffect(() => {
    if (projects.length > 0) {
      dismissOnboarding();
      setDismissed(true);
    }
  }, [projects.length]);

  const skip = useCallback((): void => {
    dismissOnboarding();
    setDismissed(true);
    closeOverlay();
  }, [closeOverlay]);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        skip();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [visible, skip]);

  const openProject = useCallback(async (): Promise<void> => {
    setOpening(true);
    setStartError(null);
    try {
      const path = await pickProjectFolder();
      if (path !== null) {
        if (modelChoice.trim()) await startSession(path, modelChoice.trim());
        else await startSession(path);
        if (useAppStore.getState().id !== null) {
          skip();
        } else {
          setStartError(
            useAppStore.getState().error ?? 'Helion could not start a session in that folder.',
          );
        }
      }
    } catch (err) {
      setStartError(err instanceof Error ? err.message : String(err));
    } finally {
      setOpening(false);
    }
  }, [startSession, skip, modelChoice]);

  if (!visible) return null;
  return (
    <Dialog
      open
      onClose={skip}
      ariaLabel="Welcome to Helion"
      className="onboarding"
      title={step === 0 ? 'Build with Helion.' : 'Choose your first project'}
      footer={
        <>
          <Button variant="ghost" onClick={skip}>
            Skip for now
          </Button>
          {step === 0 ? (
            <Button onClick={() => setStep(1)}>Continue</Button>
          ) : (
            <Button loading={opening} onClick={() => void openProject()}>
              Open project
            </Button>
          )}
        </>
      }
    >
      {step === 0 ? (
        <>
          <div className="home-emblem">
            <IconLogoMark size={48} />
          </div>
          <p className="onboarding-description">
            Use the default model or enter a model ID from your configuration. You can switch models
            during a session.
          </p>
          <Input
            label="Model ID (optional)"
            value={modelChoice}
            onChange={(e) => setModelChoice(e.target.value)}
            placeholder={model ?? 'Default model'}
          />
        </>
      ) : (
        <>
          <p className="onboarding-description">
            Choose the folder Helion should work in. You can switch projects from the sidebar.
          </p>
          {startError !== null && (
            <p role="alert" className="onboarding-error" data-testid="onboarding-error">
              {startError}
            </p>
          )}
        </>
      )}
    </Dialog>
  );
}
