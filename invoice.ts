/**
 * Invoice generation.
 *
 * An invoice is a snapshot: once issued it never changes. Corrections are
 * separate credit notes. Anything that rewrites an issued invoice makes
 * accounting and tax reporting impossible, so the type below has no
 * mutating operations — you build a new one.
 */

import { add, money, subtract, type Money } from './money.js';

export type LineItemKind = 'subscription' | 'proration' | 'seat' | 'discount' | 'tax' | 'credit';

export interface LineItem {
  description: string;
  kind: LineItemKind;
  amount: Money;
  quantity: number;
}

export type InvoiceStatus = 'draft' | 'open' | 'paid' | 'void' | 'uncollectible';

export interface Invoice {
  id: string;
  customerId: string;
  subscriptionId: string | null;
  status: InvoiceStatus;
  currency: Money['currency'];
  lineItems: readonly LineItem[];
  subtotal: Money;
  total: Money;
  periodStart: Date;
  periodEnd: Date;
  issuedAt: Date;
  dueAt: Date;
}

export class InvoiceBuilder {
  private readonly items: LineItem[] = [];
  private currency: Money['currency'] | null = null;

  constructor(
    private readonly customerId: string,
    private readonly periodStart: Date,
    private readonly periodEnd: Date,
  ) {}

  addItem(description: string, kind: LineItemKind, amount: Money, quantity = 1): this {
    if (this.currency !== null && amount.currency !== this.currency) {
      throw new Error(`Invoice is in ${this.currency}; cannot add a ${amount.currency} line item`);
    }

    this.currency = amount.currency;
    this.items.push({ description, kind, amount, quantity });
    return this;
  }

  /**
   * Applies a percentage discount to the current subtotal.
   * Discounts are negative line items so the arithmetic stays additive and
   * the customer can see exactly what they saved.
   */
  applyDiscount(description: string, percentOff: number): this {
    if (percentOff <= 0 || percentOff >= 100) {
      throw new Error('Discount must be between 0 and 100 exclusive');
    }

    const subtotal = this.subtotal();
    const discountAmount = money(-Math.round((subtotal.amount * percentOff) / 100), subtotal.currency);

    return this.addItem(description, 'discount', discountAmount);
  }

  subtotal(): Money {
    if (this.items.length === 0) {
      return money(0, this.currency ?? 'USD');
    }

    return this.items.reduce(
      (carry, item) => add(carry, money(item.amount.amount * item.quantity, item.amount.currency)),
      money(0, this.items[0]!.amount.currency),
    );
  }

  /**
   * Builds the invoice. `taxRate` is a fraction (0.075 = 7.5%).
   */
  build(id: string, taxRate = 0, dueInDays = 7, now = new Date()): Invoice {
    if (this.items.length === 0) {
      throw new Error('Cannot build an invoice with no line items');
    }

    const subtotal = this.subtotal();

    if (taxRate > 0) {
      const tax = money(Math.round(subtotal.amount * taxRate), subtotal.currency);
      this.addItem('Tax', 'tax', tax);
    }

    const total = this.subtotal();
    const dueAt = new Date(now.getTime() + dueInDays * 24 * 60 * 60 * 1000);

    return {
      id,
      customerId: this.customerId,
      subscriptionId: null,
      status: 'open',
      currency: subtotal.currency,
      lineItems: [...this.items],
      subtotal,
      total,
      periodStart: this.periodStart,
      periodEnd: this.periodEnd,
      issuedAt: now,
      dueAt,
    };
  }
}

/** A credit note reverses part of an issued invoice without editing it. */
export function creditNote(original: Invoice, amount: Money, reason: string, id: string): Invoice {
  if (amount.currency !== original.currency) {
    throw new Error('Credit note currency must match the invoice');
  }

  if (amount.amount > original.total.amount) {
    throw new Error('Credit cannot exceed the invoice total');
  }

  return {
    id,
    customerId: original.customerId,
    subscriptionId: original.subscriptionId,
    status: 'open',
    currency: original.currency,
    lineItems: [
      {
        description: `Credit: ${reason}`,
        kind: 'credit',
        amount: money(-amount.amount, amount.currency),
        quantity: 1,
      },
    ],
    subtotal: money(-amount.amount, amount.currency),
    total: money(-amount.amount, amount.currency),
    periodStart: original.periodStart,
    periodEnd: original.periodEnd,
    issuedAt: new Date(),
    dueAt: new Date(),
  };
}

export { subtract };
