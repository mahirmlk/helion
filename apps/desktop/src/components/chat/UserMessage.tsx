import { memo } from 'react';
import type React from 'react';
import { IconButton, IconCopy, IconEdit, IconTrash } from '../../ui/index.js';
import { useAppStore } from '../../state/store.js';
import type { ChatMessage } from '../../state/types.js';

function UserMessageImpl({ message }: { message: ChatMessage }): React.ReactElement {
  const sendUserMessage = useAppStore((s) => s.sendUserMessage);

  const copy = (): void => {
    void navigator.clipboard?.writeText(message.text).catch(() => undefined);
  };

  return (
    <div className="message-user">
      <div className="message-head">
        <span className="message-author">You</span>
        <span className="message-actions">
          <IconButton label="Copy message" onClick={copy}>
            <IconCopy size={16} />
          </IconButton>
          <IconButton label="Retry message" onClick={() => void sendUserMessage(message.text)}>
            <IconEdit size={16} />
          </IconButton>
          <IconButton label="Edit prompt (not yet available)" disabled>
            <IconEdit size={16} />
          </IconButton>
          <IconButton label="Delete message (not yet available)" disabled>
            <IconTrash size={16} />
          </IconButton>
        </span>
      </div>
      <div className="message-user-text">{message.text}</div>
    </div>
  );
}

export const UserMessage = memo(UserMessageImpl);
