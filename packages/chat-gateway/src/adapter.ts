export type ChatUser = {
  id: number;
  username?: string;
  firstName?: string;
  isBot: boolean;
};

export type ChatChannel = {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
};

export type ChatMessage = {
  messageId: number;
  from: ChatUser;
  chat: ChatChannel;
  text: string;
  timestamp: number;
};

export type ChatCallbackQuery = {
  id: string;
  from: ChatUser;
  chat: ChatChannel;
  data: string;
};

export type InlineButton = { text: string; callbackData: string };

export type ChatTransport = {
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(
    chatId: number,
    text: string,
    opts?: { replyMarkup?: InlineButton[][] },
  ): Promise<number>;
  editMessage(chatId: number, messageId: number, text: string): Promise<void>;
  answerCallback(callbackId: string, text?: string): Promise<void>;
  onMessage(handler: (msg: ChatMessage) => void): void;
  onCallback(handler: (cb: ChatCallbackQuery) => void): void;
};

export type ChatAdapter = {
  transport: ChatTransport;
  botUser: ChatUser;
};
