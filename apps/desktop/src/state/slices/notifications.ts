import type { StateCreator } from 'zustand';
import type { AppStore } from '../types.js';

export type NotificationKind = 'success' | 'info' | 'warning' | 'error';

export type AppNotification = {
  kind: NotificationKind;
  message: string;
  at: number;
};

export type NotificationsState = {
  lastNotification: AppNotification | null;
  recordNotification(kind: NotificationKind, message: string): void;
};

export const createNotificationsSlice: StateCreator<AppStore, [], [], NotificationsState> = (
  set,
) => ({
  lastNotification: null,

  recordNotification(kind, message) {
    set({ lastNotification: { kind, message, at: Date.now() } });
  },
});
