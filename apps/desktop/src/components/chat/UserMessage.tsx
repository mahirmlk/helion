import { memo } from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import type { ChatMessage } from '../../state/types.js';
import { IconButton, IconCopy, IconEdit, IconSend, IconTrash } from '../../ui/index.js';

function UserMessageImpl({ message }: { message: ChatMessage }): React.ReactElement {
  const sendUserMessage = useAppStore((s) => s.sendUserMessage);
  const setDraft = useAppStore((s) => s.setDraft);

  const copy = (): void => {
    void navigator.clipboard?.writeText(message.text).catch(() => undefined);
  };

  const editPrompt = (): void => {
    setDraft(message.text);
    document.getElementById('chat-composer')?.focus();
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
            <IconSend size={16} />
          </IconButton>
          <IconButton label="Edit prompt in composer" onClick={editPrompt}>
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
