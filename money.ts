/**
 * Money handling.
 *
 * All amounts are integer minor units (cents/kobo). Never floats —
 * 0.1 + 0.2 !== 0.3 and that is not acceptable in billing.
 */

export type Currency = 'USD' | 'NGN' | 'GBP' | 'EUR';

/** Minor units, e.g. 1000 = $10.00 */
export type Minor = number;

export interface Money {
  amount: Minor;
  currency: Currency;
}

/** Currencies whose minor unit has 2 decimal places. */
const EXPONENT: Record<Currency, number> = {
  USD: 2,
  NGN: 2,
  GBP: 2,
  EUR: 2,
};

export function money(amount: Minor, currency: Currency): Money {
  if (!Number.isInteger(amount)) {
    throw new Error(`Amount must be an integer in minor units, got ${amount}`);
  }
  return { amount, currency };
}

export function format(m: Money): string {
  const exponent = EXPONENT[m.currency] ?? 2;
  const divisor = 10 ** exponent;
  const value = (m.amount / divisor).toFixed(exponent);
  const symbol = { USD: '$', NGN: '₦', GBP: '£', EUR: '€' }[m.currency];
  return `${symbol}${value}`;
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount + b.amount, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount - b.amount, a.currency);
}

export function allocate(m: Money, numerator: number, denominator: number): Money {
  if (denominator === 0) {
    throw new Error('Cannot allocate with a zero denominator');
  }
  return money(Math.round((m.amount * numerator) / denominator), m.currency);
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
}
