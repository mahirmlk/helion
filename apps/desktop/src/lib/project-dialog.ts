import { open as openDialog } from '@tauri-apps/plugin-dialog';

export async function pickProjectFolder(): Promise<string | null> {
  try {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: 'Select a project folder',
    });
    return typeof selected === 'string' && selected.length > 0 ? selected : null;
  } catch {
    return null;
  }
}
