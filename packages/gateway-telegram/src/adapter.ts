export type TelegramUser = {
  id: number;
  username?: string;
  firstName?: string;
  isBot: boolean;
};

export type TelegramChat = {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
};

export type TelegramMessage = {
  messageId: number;
  from: TelegramUser;
  chat: TelegramChat;
  text: string;
  timestamp: number;
};

export type TelegramCallbackQuery = {
  id: string;
  from: TelegramUser;
  chat: TelegramChat;
  data: string;
};

export type InlineButton = { text: string; callbackData: string };

export type TelegramTransport = {
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(
    chatId: number,
    text: string,
    opts?: { replyMarkup?: InlineButton[][] },
  ): Promise<number>;
  editMessage(chatId: number, messageId: number, text: string): Promise<void>;
  answerCallback(callbackId: string, text?: string): Promise<void>;
  onMessage(handler: (msg: TelegramMessage) => void): void;
  onCallback(handler: (cb: TelegramCallbackQuery) => void): void;
};

export type TelegramAdapter = {
  transport: TelegramTransport;
  botUser: TelegramUser;
};
