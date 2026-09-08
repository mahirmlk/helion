import { create } from 'zustand';
import { createArtifactsSlice } from './slices/artifacts.js';
import { createChatSlice } from './slices/chat.js';
import { createComposerSlice } from './slices/composer.js';
import { createEditorSlice } from './slices/editor.js';
import { createFilesSlice } from './slices/files.js';
import { createNavigationSlice } from './slices/navigation.js';
import { createNotificationsSlice } from './slices/notifications.js';
import { createOverlaysSlice } from './slices/overlays.js';
import { createSettingsSlice } from './slices/settings.js';
import { createTasksSlice } from './slices/tasks.js';
import { createTerminalSlice } from './slices/terminal.js';
import { createWorkspaceSlice } from './slices/workspace.js';
import type { AppStore } from './types.js';

export const useAppStore = create<AppStore>()((...a) => ({
  ...createWorkspaceSlice(...a),
  ...createChatSlice(...a),
  ...createNavigationSlice(...a),
  ...createComposerSlice(...a),
  ...createFilesSlice(...a),
  ...createEditorSlice(...a),
  ...createTerminalSlice(...a),
  ...createArtifactsSlice(...a),
  ...createTasksSlice(...a),
  ...createSettingsSlice(...a),
  ...createOverlaysSlice(...a),
  ...createNotificationsSlice(...a),
}));
