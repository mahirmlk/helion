import { useEffect, useState } from 'react';
import type React from 'react';
import { getRecentModels, pushRecentModel } from '../../lib/recent-models.js';
import { useAppStore } from '../../state/store.js';
import { Button, Dialog, Input } from '../../ui/index.js';

export type SwitchModelDialogProps = {
  open: boolean;
  onClose(): void;
  currentModel: string | null;
};

/**
 * Shared model switcher used by the header model menu and the composer
 * footer picker (HELION_SHIP §6: same picker in both places). Switching
 * records the recent model and asks the runtime to switch the active
 * session; failure surfaces through the store's error path.
 */
export function SwitchModelDialog({
  open,
  onClose,
  currentModel,
}: SwitchModelDialogProps): React.ReactElement {
  const switchToModel = useAppStore((s) => s.switchToModel);
  const [value, setValue] = useState('');
  const [recentModels, setRecentModels] = useState<string[]>(() => getRecentModels());

  useEffect(() => {
    if (open) {
      setValue(currentModel ?? '');
      setRecentModels(getRecentModels());
    }
  }, [open, currentModel]);

  const confirm = (raw: string): void => {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return;
    pushRecentModel(trimmed);
    setRecentModels(getRecentModels());
    void switchToModel(trimmed);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Switch model"
      onConfirm={() => confirm(value)}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
      }
    >
      {recentModels.length > 0 ? (
        <div className="model-recent">
          <span className="model-recent-label">Recent</span>
          <div className="model-recent-list">
            {recentModels.map((entry) => (
              <button
                key={entry}
                type="button"
                className="model-recent-item"
                onClick={() => confirm(entry)}
              >
                {entry}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        label="Model id"
        placeholder="e.g. claude-sonnet-4-5"
      />
    </Dialog>
  );
}
