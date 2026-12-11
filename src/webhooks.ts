/**
 * Webhook idempotency.
 *
 * Payment providers retry webhooks. They retry a lot — five or six times
 * over several days is normal. If a webhook handler is not idempotent,
 * a retried `invoice.paid` sends the customer's email twice, or ships
 * their order twice, or credits their account twice.
 *
 * The record below is deliberately boring: event id, handler, processed-at.
 * Anything more elaborate is usually solving a problem that event ids
 * already solve.
 */

export interface ProcessedEvent {
  eventId: string;
  handler: string;
  processedAt: Date;
  result?: unknown;
}

export interface IdempotencyStore {
  has(eventId: string, handler: string): Promise<boolean>;
  remember(record: ProcessedEvent): Promise<void>;
  /** Return a stored result for a previously processed event. */
  result(eventId: string, handler: string): Promise<unknown | undefined>;
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly seen = new Map<string, ProcessedEvent>();

  private key(eventId: string, handler: string): string {
    return `${handler}::${eventId}`;
  }

  async has(eventId: string, handler: string): Promise<boolean> {
    return this.seen.has(this.key(eventId, handler));
  }

  async remember(record: ProcessedEvent): Promise<void> {
    this.seen.set(this.key(record.eventId, record.handler), record);
  }

  async result(eventId: string, handler: string): Promise<unknown | undefined> {
    return this.seen.get(this.key(eventId, handler))?.result;
  }

  size(): number {
    return this.seen.size;
  }
}

export interface WebhookEvent<T = unknown> {
  id: string;
  type: string;
  data: T;
}

export interface WebhookResult<T> {
  /** True when this call actually did the work. */
  processed: boolean;
  /** True when the event had already been handled. */
  duplicate: boolean;
  value?: T;
}

/**
 * Wraps a handler so it runs at most once per (event id, handler name).
 *
 * Note the handler name is part of the key: the same event legitimately
 * triggers several different handlers, and each must see it exactly once.
 */
export class IdempotentWebhookProcessor {
  constructor(private readonly store: IdempotencyStore) {}

  async process<TEvent, TResult>(options: {
    event: WebhookEvent<TEvent>;
    handlerName: string;
    handler: (event: WebhookEvent<TEvent>) => Promise<TResult>;
  }): Promise<WebhookResult<TResult>> {
    const { event, handlerName, handler } = options;

    if (await this.store.has(event.id, handlerName)) {
      return {
        processed: false,
        duplicate: true,
        value: (await this.store.result(event.id, handlerName)) as TResult | undefined,
      };
    }

    const value = await handler(event);

    await this.store.remember({
      eventId: event.id,
      handler: handlerName,
      processedAt: new Date(),
      result: value,
    });

    return { processed: true, duplicate: false, value };
  }
}
