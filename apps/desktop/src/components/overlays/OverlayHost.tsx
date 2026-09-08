import { useEffect, useSyncExternalStore } from 'react';
import type React from 'react';
import {
  getShortcutsSnapshot,
  isCapturing,
  matchesEvent,
  subscribeShortcuts,
} from '../../lib/shortcuts.js';
import { useAppStore } from '../../state/store.js';
import { NewSessionSheet } from '../sessions/NewSessionSheet.js';
import './overlays.css';
import { CommandCenter } from './CommandCenter.js';
import { GlobalSearch } from './GlobalSearch.js';
import { Onboarding } from './Onboarding.js';
import { QueueEffects } from './QueueEffects.js';

function useGlobalOverlayShortcuts(): void {
  const shortcuts = useSyncExternalStore(subscribeShortcuts, getShortcutsSnapshot);
  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if (isCapturing()) return;
      const state = useAppStore.getState();
      if (matchesEvent(event, shortcuts.newSession)) {
        event.preventDefault();
        state.openOverlay('newSession');
        return;
      }
      if (matchesEvent(event, shortcuts.commandCenter)) {
        event.preventDefault();
        state.openOverlay('commandCenter');
        return;
      }
      if (matchesEvent(event, shortcuts.globalSearch)) {
        event.preventDefault();
        state.openOverlay('globalSearch');
        return;
      }
      if (matchesEvent(event, shortcuts.openSettings)) {
        event.preventDefault();
        state.navigate({ name: 'settings', section: 'general' });
        return;
      }
      if (matchesEvent(event, shortcuts.findInChat)) {
        event.preventDefault();
        state.setFindInChatOpen(true);
        return;
      }
      if (matchesEvent(event, shortcuts.closeTab)) {
        event.preventDefault();
        if (state.activeTabId !== null) state.closeTab(state.activeTabId);
        return;
      }
      if (event.key === 'Tab' && (event.ctrlKey || event.metaKey) && !event.altKey) {
        event.preventDefault();
        state.cycleSession(1);
        return;
      }
      if (event.key === 'Escape') {
        if (state.activeOverlay !== null) {
          state.closeOverlay();
        } else if (state.findInChatOpen) {
          state.setFindInChatOpen(false);
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [shortcuts]);
}

export function OverlayHost(): React.ReactElement {
  const activeOverlay = useAppStore((s) => s.activeOverlay);
  const closeOverlay = useAppStore((s) => s.closeOverlay);
  useGlobalOverlayShortcuts();
  return (
    <>
      <CommandCenter open={activeOverlay === 'commandCenter'} />
      <GlobalSearch open={activeOverlay === 'globalSearch'} />
      {activeOverlay === 'newSession' ? <NewSessionSheet open onClose={closeOverlay} /> : null}
      <Onboarding />
      <QueueEffects />
    </>
  );
}
