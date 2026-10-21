import { useEffect, useState } from 'react';
import type React from 'react';
import { Dialog, Input } from '../../ui/index.js';

export type RenameDialogProps = {
  open: boolean;
  title: string;
  initialValue: string;
  onConfirm(value: string): void;
  onClose(): void;
};

export function RenameDialog({
  open,
  title,
  initialValue,
  onConfirm,
  onClose,
}: RenameDialogProps): React.ReactElement {
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    if (open) setValue(initialValue);
  }, [open, initialValue]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      onConfirm={() => {
        const trimmed = value.trim();
        if (trimmed.length > 0) onConfirm(trimmed);
        onClose();
      }}
      footer={
        <button
          type="button"
          className="hl-button hl-button-secondary hl-button-md"
          onClick={onClose}
        >
          Cancel
        </button>
      }
    >
      <Input value={value} onChange={(e) => setValue(e.target.value)} label="Name" maxLength={80} />
    </Dialog>
  );
}
