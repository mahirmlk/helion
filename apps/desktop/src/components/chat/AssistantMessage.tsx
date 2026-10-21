import { Markdown } from '@helion/ui';
import { memo } from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import type { ChatMessage } from '../../state/types.js';
import {
  IconButton,
  IconCopy,
  IconEdit,
  IconExternalLink,
  IconPanelRight,
  IconSend,
} from '../../ui/index.js';

export type AssistantMessageProps = {
  message: ChatMessage;
  lastUserText: string;
};

function AssistantMessageImpl({
  message,
  lastUserText,
}: AssistantMessageProps): React.ReactElement {
  const sendUserMessage = useAppStore((s) => s.sendUserMessage);

  const copy = (): void => {
    void navigator.clipboard?.writeText(message.text).catch(() => undefined);
  };

  return (
    <div className="message-assistant">
      <div className="message-head">
        <span className="message-author message-author-helion">Helion</span>
        <span className="message-actions">
          <IconButton label="Copy message" onClick={copy}>
            <IconCopy size={16} />
          </IconButton>
          <IconButton
            label="Retry message"
            disabled={lastUserText.length === 0}
            onClick={() => void sendUserMessage(lastUserText)}
          >
            <IconSend size={16} />
          </IconButton>
          <IconButton label="Edit prompt (not yet available)" disabled>
            <IconEdit size={16} />
          </IconButton>
          <IconButton label="Branch from here (not yet available)" disabled>
            <IconExternalLink size={16} />
          </IconButton>
          <IconButton label="Add to context (not yet available)" disabled>
            <IconPanelRight size={16} />
          </IconButton>
        </span>
      </div>
      {message.role === 'assistant' ? (
        <Markdown text={message.text} {...(message.streaming ? { streaming: true } : {})} />
      ) : (
        <div className="message-user-text">{message.text}</div>
      )}
    </div>
  );
}

export const AssistantMessage = memo(AssistantMessageImpl);
