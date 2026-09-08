import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type React from 'react';
import { Button, Input } from '../../ui/index.js';
import { loadJson, saveJson } from '../../lib/persist.js';
import { useAppStore } from '../../state/store.js';
import { pickProjectFolder } from '../../lib/project-dialog.js';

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
  const switchToModel = useAppStore((s) => s.switchToModel);

  const [step, setStep] = useState(0);
  const [dismissed, setDismissed] = useState(() => loadOnboardingDismissed().dismissed);
  const [modelChoice, setModelChoice] = useState('');
  const [opening, setOpening] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const visible = dismissed === false && projects.length === 0;

  useEffect(() => {
    if (projects.length > 0) {
      dismissOnboarding();
      setDismissed(true);
    }
  }, [projects.length]);

  const finish = useCallback((): void => {
    dismissOnboarding();
    setDismissed(true);
  }, []);

  const skip = useCallback((): void => {
    dismissOnboarding();
    setDismissed(true);
  }, []);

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
        await startSession(path);
        if (useAppStore.getState().id !== null) {
          finish();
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
  }, [startSession, finish]);

  const startBuilding = useCallback((): void => {
    const trimmed = modelChoice.trim();
    if (trimmed.length > 0 && trimmed !== model) {
      void switchToModel(trimmed);
    }
    finish();
  }, [modelChoice, model, switchToModel, finish]);

  const body = useMemo(() => {
    if (step === 0) {
      return (
        <>
          <h2 className="onboarding-title">Build with Helion.</h2>
          <p className="onboarding-description">
            A calm workspace for autonomous engineering.
          </p>
        </>
      );
    }
    if (step === 1) {
      return (
        <>
          <h2 className="onboarding-title">Choose your first project</h2>
          <p className="onboarding-description">
            Give Helion a place to work. You can add more projects later.
          </p>
          {startError !== null ? (
            <p role="alert" className="onboarding-error" data-testid="onboarding-error">
              {startError}
            </p>
          ) : null}
        </>
      );
    }
    return (
      <>
        <h2 className="onboarding-title">Choose your model</h2>
        <p className="onboarding-description">
          Enter the model id to use for new sessions. You can change this anytime in Settings.
        </p>
        <Input
          value={modelChoice}
          onChange={(e) => setModelChoice(e.target.value)}
          placeholder={model ?? 'model id'}
          aria-label="Model id"
          className="onboarding-input"
        />
      </>
    );
  }, [step, modelChoice, model, startError]);

  if (!visible) return null;

  return createPortal(
    <div className="onboarding-overlay" role="presentation">
      <div className="onboarding" role="dialog" aria-modal="true" aria-label="Welcome to Helion">
        <div className="onboarding-steps" aria-hidden="true">
          {[0, 1, 2].map((index) => (
            <span
              key={index}
              className={index <= step ? 'onboarding-step onboarding-step-active' : 'onboarding-step'}
            />
          ))}
        </div>
        {body}
        <div className="onboarding-actions">
          <Button variant="secondary" size="sm" onClick={skip}>
            Skip for now
          </Button>
          {step === 0 ? (
            <Button size="sm" onClick={() => setStep(1)}>
              Continue
            </Button>
          ) : null}
          {step === 1 ? (
            <Button size="sm" onClick={() => void openProject()} disabled={opening}>
              Open project
            </Button>
          ) : null}
          {step === 2 ? (
            <Button size="sm" onClick={startBuilding}>
              Start building
            </Button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
