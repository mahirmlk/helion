import type {
  TelegramCallbackQuery,
  TelegramMessage,
  TelegramTransport,
  TelegramUser,
} from './adapter.js';

type Handler<M> = (m: M) => void;

export type InMemoryTransportOptions = {
  botUser?: TelegramUser;
};

export class InMemoryTelegramTransport implements TelegramTransport {
  private messageHandlers: Handler<TelegramMessage>[] = [];
  private callbackHandlers: Handler<TelegramCallbackQuery>[] = [];
  private started = false;
  private nextMessageId = 1;
  private nextCallbackId = 'cb_1';
  public readonly botUser: TelegramUser;

  constructor(opts: InMemoryTransportOptions = {}) {
    this.botUser = opts.botUser ?? {
      id: 99_999,
      username: 'helion_bot',
      firstName: 'Helion',
      isBot: true,
    };
  }

  async start(): Promise<void> {
    this.started = true;
  }

  async stop(): Promise<void> {
    this.started = false;
  }

  isStarted(): boolean {
    return this.started;
  }

  async sendMessage(
    chatId: number,
    text: string,
    opts?: { replyMarkup?: Array<Array<{ text: string; callbackData: string }>> },
  ): Promise<number> {
    const id = this.nextMessageId++;
    const entry: {
      messageId: number;
      chatId: number;
      text: string;
      replyMarkup?: Array<Array<{ text: string; callbackData: string }>>;
    } = { messageId: id, chatId, text };
    if (opts?.replyMarkup) entry.replyMarkup = opts.replyMarkup;
    this.lastSent.push(entry);
    return id;
  }

  async editMessage(chatId: number, messageId: number, text: string): Promise<void> {
    const target = this.lastSent.find((m) => m.messageId === messageId && m.chatId === chatId);
    if (target) target.text = text;
  }

  async answerCallback(callbackId: string, _text?: string): Promise<void> {
    this.answeredCallbacks.push(callbackId);
  }

  onMessage(handler: Handler<TelegramMessage>): void {
    this.messageHandlers.push(handler);
  }

  onCallback(handler: Handler<TelegramCallbackQuery>): void {
    this.callbackHandlers.push(handler);
  }

  public lastSent: Array<{
    messageId: number;
    chatId: number;
    text: string;
    replyMarkup?: Array<Array<{ text: string; callbackData: string }>> | undefined;
  }> = [];

  public answeredCallbacks: string[] = [];

  injectMessage(
    msg: Omit<TelegramMessage, 'messageId' | 'timestamp'> & { timestamp?: number },
  ): number {
    const messageId = this.nextMessageId++;
    const m: TelegramMessage = {
      messageId,
      from: msg.from,
      chat: msg.chat,
      text: msg.text,
      timestamp: msg.timestamp ?? Date.now(),
    };
    for (const h of this.messageHandlers) h(m);
    return messageId;
  }

  injectCallback(cb: Omit<TelegramCallbackQuery, 'id'>): string {
    const id = this.nextCallbackId;
    this.nextCallbackId = `cb_${Number.parseInt(this.nextCallbackId.slice(3), 10) + 1}`;
    const c: TelegramCallbackQuery = { id, ...cb };
    for (const h of this.callbackHandlers) h(c);
    return id;
  }
}
